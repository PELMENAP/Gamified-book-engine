import type { BlockId } from '@gbe/format'
import type { PacingController } from './pacing.ts'
import type { RenderedChapter } from './render.ts'

export interface VisibilitySample {
  primaryBlockId: BlockId | null
  primaryIndex: number
  visibleCount: number
}

export interface VisibilityObserverOptions {
  rendered: RenderedChapter
  pacing?: Pick<PacingController, 'setVisibleRange'>
  root?: Element | Document | null
  rootMargin?: string
  threshold?: number | number[]
  onChange: (sample: VisibilitySample) => void
  onVisible?: (index: number) => void
  isRevealed?: (index: number) => boolean
  ObserverCtor?: typeof IntersectionObserver
}

export interface VisibilityObserverHandle {
  getSample(): VisibilitySample
  refresh(): void
  disconnect(): void
}

export function createVisibilityObserver(options: VisibilityObserverOptions): VisibilityObserverHandle {
  const { rendered } = options
  const slots = rendered.virtualized
    ? Array.from(rendered.container.children).filter(el => el.classList.contains('gbe-vslot'))
    : []
  const visible = new Set<number>()
  const areas = new Float64Array(rendered.blocks.length)
  const slotAreas = new Float64Array(slots.length)
  let disconnected = false
  let sample: VisibilitySample = { primaryBlockId: null, primaryIndex: -1, visibleCount: 0 }

  const Ctor = options.ObserverCtor ?? (typeof IntersectionObserver !== 'undefined' ? IntersectionObserver : undefined)
  if (Ctor === undefined) {
    return {
      getSample: () => sample,
      refresh: () => undefined,
      disconnect: () => undefined,
    }
  }

  const updateSample = (): void => {
    if (disconnected) return
    let bestIndex = -1
    let bestRatio = 0
    let visibleCount = 0
    let first = rendered.blocks.length
    let last = -1
    for (const index of visible) {
      if (rendered.virtualized && rendered.blocks[index]?.parentNode !== slots[index]) continue
      const ratio = areas[index] ?? 0
      if (ratio <= 0) continue
      if (index < first) first = index
      if (index > last) last = index
      if (options.isRevealed?.(index) === false) continue
      options.onVisible?.(index)
      visibleCount++
      if (ratio > bestRatio || (ratio === bestRatio && (bestIndex < 0 || index < bestIndex))) {
        bestRatio = ratio
        bestIndex = index
      }
    }
    options.pacing?.setVisibleRange(first, last)
    const primaryBlockId = bestIndex >= 0 ? (rendered.blockIds[bestIndex] ?? null) : null
    sample = { primaryBlockId, primaryIndex: bestIndex, visibleCount }
    options.onChange(sample)
  }

  const observerInit: IntersectionObserverInit = {
    root: options.root ?? null,
    threshold: options.threshold ?? [0, 0.25, 0.5, 0.75, 1],
  }
  if (options.rootMargin !== undefined) observerInit.rootMargin = options.rootMargin

  const observer = new Ctor((entries, source) => {
    if (disconnected) return
    let updateWindow = false
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i]
      if (entry === undefined) continue
      const target = entry.target
      const attr = target.getAttribute('data-block-index')
      if (attr === null) continue
      const idx = Number(attr)
      const block = rendered.blocks[idx]
      if (!block) continue
      let area = 0
      if (entry.isIntersecting && entry.intersectionRatio > 0) {
        const size = entry.intersectionRect?.width * entry.intersectionRect?.height
        area = size > 0 ? size : entry.intersectionRatio
      }
      if (target === block) {
        areas[idx] = area
        if (!rendered.virtualized) {
          if (area > 0) visible.add(idx)
          else visible.delete(idx)
        }
      } else if (target === slots[idx]) {
        updateWindow = true
        slotAreas[idx] = area
        if (area > 0) {
          if (typeof source?.unobserve !== 'function') {
            areas[idx] = block.parentNode === target ? area : 0
          } else if (!visible.has(idx)) {
            areas[idx] = 0
            source.observe(block)
          }
          visible.add(idx)
        } else if (visible.delete(idx)) {
          source?.unobserve?.(block)
          areas[idx] = 0
        }
      }
    }
    if (updateWindow) {
      let center = -1
      let largest = 0
      for (const index of visible) {
        const area = slotAreas[index] ?? 0
        if (area > largest || (area === largest && index < center)) {
          center = index
          largest = area
        }
      }
      if (center >= 0) rendered.mountWindow(center)
    }
    updateSample()
  }, observerInit)

  const elements = rendered.virtualized ? slots : rendered.blocks
  for (let i = 0; i < elements.length; i++) {
    const el = elements[i]
    if (el !== undefined) observer.observe(el)
  }

  return {
    getSample: () => sample,
    refresh: updateSample,
    disconnect: () => {
      disconnected = true
      visible.clear()
      observer.disconnect()
    },
  }
}
