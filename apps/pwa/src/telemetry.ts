import { createReadingTelemetry, type ChapterVisit } from '@gbe/core'
import { COPY_THRESHOLD_CHARS, LOG_TICK_MS, type CompiledChapter, type ResolvedChapter } from '@gbe/format'
import type { RenderedChapter, VisibilityObserverHandle } from '@gbe/reader-dom'

interface TelemetryOptions {
  chapter: CompiledChapter
  resolved: ResolvedChapter
  rendered: RenderedChapter
  observer: VisibilityObserverHandle
  visit: ChapterVisit
  enabled(): boolean
  onChange(): void
  onSpeedSource?(read: () => number): void
}

function copiedFrom(rendered: RenderedChapter, range: Range): string | null {
  let first = null
  let length = 0
  const doc = rendered.container.ownerDocument
  for (let i = 0; i < rendered.blocks.length; i++) {
    const block = rendered.blocks[i]
    if (!block?.isConnected || !range.intersectsNode(block)) continue
    const walker = doc.createTreeWalker(block, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!range.intersectsNode(node)) continue
      if (node.parentElement?.closest('button, [data-gbe-annotation], .gbe-sr-only, input, textarea, [aria-hidden=true]')) continue
      const start = node === range.startContainer ? range.startOffset : 0
      const end = node === range.endContainer ? range.endOffset : (node as Text).length
      if (end <= start) continue
      first ??= rendered.blockIds[i] ?? null
      length += end - start
      if (length >= COPY_THRESHOLD_CHARS) return first
    }
  }
  return null
}

export function attachTelemetry(options: TelemetryOptions): () => void {
  const { chapter, resolved, visit, rendered, observer, enabled, onChange } = options
  const doc = rendered.container.ownerDocument
  const view = doc.defaultView
  if (!view || !enabled()) return () => undefined
  const telemetry = createReadingTelemetry(chapter, resolved, visit)
  options.onSpeedSource?.(telemetry.speed)
  const controller = new AbortController()
  const signal = controller.signal
  const events = { passive: true, capture: true, signal }
  let lastActive = performance.now()
  let lastTick = lastActive
  let lastScroll = view.scrollY

  const active = () => !doc.hidden && rendered.container.isConnected && enabled()
  const markActive = () => {
    if (active()) lastActive = performance.now()
  }
  const reset = () => {
    telemetry.pause()
    lastActive = performance.now()
    lastTick = lastActive
    lastScroll = view.scrollY
  }
  const tick = () => {
    if (!active()) {
      reset()
      return
    }
    const now = performance.now()
    const elapsed = now - lastTick
    lastTick = now
    const scroll = view.scrollY
    if (lastScroll !== scroll) {
      lastActive = now
      lastScroll = scroll
    }
    const id = observer.getSample().primaryBlockId
    if (telemetry.tick(id, elapsed, now - lastActive)) onChange()
  }
  const onCopy = (event: ClipboardEvent) => {
    if (!active() || event.defaultPrevented || !event.isTrusted) return
    const selection = doc.getSelection()
    if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return
    const id = copiedFrom(rendered, selection.getRangeAt(0))
    if (id && telemetry.noteCopy(id, COPY_THRESHOLD_CHARS)) onChange()
  }

  doc.addEventListener('keydown', markActive, events)
  doc.addEventListener('pointerdown', markActive, events)
  doc.addEventListener('wheel', markActive, events)
  doc.addEventListener('visibilitychange', reset, { signal })
  doc.addEventListener('copy', onCopy, { passive: true, signal })
  view.addEventListener('pageshow', reset, { signal })
  const interval = view.setInterval(tick, LOG_TICK_MS)
  return () => {
    view.clearInterval(interval)
    controller.abort()
    telemetry.pause()
  }
}
