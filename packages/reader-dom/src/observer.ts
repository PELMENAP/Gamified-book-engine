import type { BlockId } from '@gbe/format'
import type { RenderedChapter } from './render.ts'

export interface VisibilitySample {
  primaryBlockId: BlockId | null
  primaryIndex: number
  visibleCount: number
}

export interface VisibilityObserverOptions {
  rendered: RenderedChapter
  root?: Element | Document | null
  rootMargin?: string
  threshold?: number | number[]
  onChange: (sample: VisibilitySample) => void
  ObserverCtor?: typeof IntersectionObserver
}

export interface VisibilityObserverHandle {
  getSample(): VisibilitySample
  disconnect(): void
}

export function createVisibilityObserver(options: VisibilityObserverOptions): VisibilityObserverHandle {
  const { rendered } = options
  const ratios = new Map<number, number>()
  let sample: VisibilitySample = { primaryBlockId: null, primaryIndex: -1, visibleCount: 0 }

  const Ctor = options.ObserverCtor ?? (typeof IntersectionObserver !== 'undefined' ? IntersectionObserver : undefined)
  if (Ctor === undefined) {
    return {
      getSample: () => sample,
      disconnect: () => undefined,
    }
  }

  const updateSample = (): void => {
    let bestIndex = -1
    let bestRatio = 0
    let visibleCount = 0
    for (const [index, ratio] of ratios) {
      if (ratio <= 0) continue
      visibleCount++
      if (ratio > bestRatio || (ratio === bestRatio && (bestIndex < 0 || index < bestIndex))) {
        bestRatio = ratio
        bestIndex = index
      }
    }
    const primaryBlockId = bestIndex >= 0 ? (rendered.blockIds[bestIndex] ?? null) : null
    sample = { primaryBlockId, primaryIndex: bestIndex, visibleCount }
    if (bestIndex >= 0 && rendered.virtualized) {
      rendered.mountWindow(bestIndex)
    }
    options.onChange(sample)
  }

  const observerInit: IntersectionObserverInit = {
    root: options.root ?? null,
    threshold: options.threshold ?? [0, 0.25, 0.5, 0.75, 1],
  }
  if (options.rootMargin !== undefined) observerInit.rootMargin = options.rootMargin

  const observer = new Ctor((entries) => {
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i]
      if (entry === undefined) continue
      const target = entry.target
      const attr = target.getAttribute('data-block-index')
      if (attr === null) continue
      const idx = Number(attr)
      if (!Number.isInteger(idx) || idx < 0) continue
      if (entry.isIntersecting && entry.intersectionRatio > 0) {
        ratios.set(idx, entry.intersectionRatio)
      } else {
        ratios.delete(idx)
      }
    }
    updateSample()
  }, observerInit)

  const elements = rendered.virtualized ? Array.from(rendered.container.children) : rendered.blocks
  for (let i = 0; i < elements.length; i++) {
    const el = elements[i]
    if (el !== undefined) observer.observe(el)
  }

  return {
    getSample: () => sample,
    disconnect: () => {
      ratios.clear()
      observer.disconnect()
    },
  }
}
