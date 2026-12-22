import { resolveReadingPosition } from '@gbe/core'
import type { BlockId, ReadingPosition, ResolvedChapter } from '@gbe/format'
import type { PacingState } from './pacing.ts'
import type { RenderedChapter } from './render.ts'

export interface ScrollTarget {
  scrollTop: number
  scrollTo?: (options: { top: number; behavior?: ScrollBehavior }) => void
}

export interface RestorePositionOptions {
  fontsReady?: Promise<unknown>
  scrollContainer?: ScrollTarget
  viewportTop?: number
}

function getFontsReady(options: RestorePositionOptions): Promise<unknown> | null {
  if (options.fontsReady !== undefined) return options.fontsReady
  if (typeof document !== 'undefined' && document.fonts?.ready !== undefined) {
    return document.fonts.ready
  }
  return null
}

export function captureReadingPosition(
  rendered: RenderedChapter, viewportTop: number, pacing?: PacingState,
): ReadingPosition | null {
  if (pacing && pacing.effectivePace !== 'flow') {
    const index = pacing.revealedBlocks - 1
    const block = rendered.blockIds[index]
    const el = rendered.blocks[index]
    if (block === undefined || el === undefined) return null
    if (rendered.virtualized && !el.parentNode) return { block, offset: 0 }
    const rect = el.getBoundingClientRect()
    const offset = rect.bottom > viewportTop ? Math.max(0, Math.round(viewportTop - rect.top)) : 0
    return { block, offset }
  }
  let lastId: BlockId | null = null
  let lastTop = 0

  const start = Math.max(rendered.mountedStart, pacing?.flowStart ?? 0)
  const end = Math.min(rendered.mountedEnd, pacing?.revealedBlocks ?? rendered.mountedEnd)
  for (let i = start; i < end; i++) {
    const el = rendered.blocks[i]
    const id = rendered.blockIds[i]
    if (el === undefined || id === undefined || (rendered.virtualized && !el.parentNode)) continue
    const rect = el.getBoundingClientRect()
    lastId = id
    lastTop = rect.top
    if (rect.bottom > viewportTop) break
  }

  if (lastId === null) return null
  return { block: lastId, offset: Math.max(0, Math.round(viewportTop - lastTop)) }
}

export async function restoreReadingPosition(
  container: HTMLElement,
  rendered: RenderedChapter,
  target: ReadingPosition | null,
  chapterBlockOrder: readonly BlockId[],
  resolved: ResolvedChapter,
  options: RestorePositionOptions = {},
): Promise<ReadingPosition | null> {
  const next = resolveReadingPosition(target, chapterBlockOrder, resolved)
  if (next === null) return null

  const blockIndex = rendered.blockIds.indexOf(next.block)
  if (blockIndex >= 0 && rendered.virtualized) {
    rendered.mountWindow(blockIndex)
  }

  const fontsReady = getFontsReady(options)
  if (fontsReady !== null) {
    await fontsReady
  }

  const el = rendered.elementById.get(next.block)
  if (el === undefined) return null
  if (rendered.virtualized) {
    if (blockIndex < rendered.mountedStart || blockIndex >= rendered.mountedEnd) {
      rendered.mountWindow(blockIndex)
    }
    if (el.parentNode?.parentNode !== rendered.container) return null
  } else if (el.parentNode !== rendered.container) return null

  const scrollTarget: ScrollTarget = options.scrollContainer ?? container
  const baseViewportTop = options.viewportTop ?? container.getBoundingClientRect().top
  const elTop = el.getBoundingClientRect().top
  const currentScrollTop = scrollTarget.scrollTop
  const desiredTop = Math.max(0, Math.round(currentScrollTop + (elTop - baseViewportTop) + next.offset))

  if (typeof scrollTarget.scrollTo === 'function') {
    scrollTarget.scrollTo({ top: desiredTop, behavior: 'instant' })
  } else {
    scrollTarget.scrollTop = desiredTop
  }
  return next
}
