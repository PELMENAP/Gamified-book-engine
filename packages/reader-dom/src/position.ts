import { resolveReadingPosition } from '@gbe/core'
import type { BlockId, ReadingPosition, ResolvedChapter } from '@gbe/format'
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

export function captureReadingPosition(rendered: RenderedChapter, viewportTop: number): ReadingPosition | null {
  const tops: number[] = []
  const bottoms: number[] = []
  const ids: BlockId[] = []

  const start = rendered.mountedStart
  const end = rendered.mountedEnd
  for (let i = start; i < end; i++) {
    const el = rendered.blocks[i]
    const id = rendered.blockIds[i]
    if (el === undefined || id === undefined) continue
    const rect = el.getBoundingClientRect()
    tops.push(rect.top)
    bottoms.push(rect.bottom)
    ids.push(id)
  }

  if (ids.length === 0) return null

  for (let i = 0; i < ids.length; i++) {
    const top = tops[i] ?? 0
    const bottom = bottoms[i] ?? 0
    const id = ids[i]
    if (id !== undefined && bottom > viewportTop) {
      return { block: id, offset: Math.max(0, Math.round(viewportTop - top)) }
    }
  }

  const lastId = ids[ids.length - 1]
  const lastTop = tops[tops.length - 1] ?? 0
  if (lastId === undefined) return null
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
