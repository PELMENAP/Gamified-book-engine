import type { WebChapter, WebLibrary } from '@gbe/platform'
import { decodeWebChapter } from './web-chapter.ts'

export type CachedChapter = ReturnType<typeof decodeWebChapter> &
  Pick<WebChapter, 'manifest' | 'packs' | 'chapterCount' | 'cardPreviews' | 'cardCosts'> & { index: number }

interface Entry {
  value: CachedChapter
  refresh: WebChapter['refresh']
  openSibling: WebChapter['openSibling']
}

function decode(raw: WebChapter, index: number): Entry {
  const { manifest, packs, chapterCount, refresh, openSibling } = raw
  return {
    value: {
      ...decodeWebChapter(raw), manifest, packs, chapterCount, index,
      ...(raw.cardPreviews ? { cardPreviews: raw.cardPreviews } : {}),
      ...(raw.cardCosts ? { cardCosts: raw.cardCosts } : {}),
    },
    refresh,
    openSibling,
  }
}

function discard(raw: WebChapter): void {
  raw.chapter.fill(0)
  raw.meta.fill(0)
}

function scheduleIdle(task: () => void): () => void {
  if (typeof requestIdleCallback === 'function' && typeof cancelIdleCallback === 'function') {
    const handle = requestIdleCallback(task)
    return () => cancelIdleCallback(handle)
  }
  const handle = setTimeout(task, 150)
  return () => clearTimeout(handle)
}

export function createChapterCache(library: WebLibrary) {
  let current: Entry | null = null
  let next: { index: number; ready: Promise<Entry | null> } | null = null
  let cancelIdle: (() => void) | null = null
  let generation = 0
  let opening = false

  function clear(): void {
    generation++
    cancelIdle?.()
    cancelIdle = null
    current = null
    next = null
    opening = false
  }

  function prefetch(): void {
    if (opening || !current || cancelIdle || next) return
    const index = current.value.index + 1
    if (index >= current.value.chapterCount) return
    const ticket = generation
    cancelIdle = scheduleIdle(() => {
      if (ticket !== generation || !current) return
      cancelIdle = null
      const ready: Promise<Entry | null> = current.openSibling(index).then((raw) => {
        if (next?.ready !== ready) {
          discard(raw)
          return null
        }
        return decode(raw, index)
      }).catch(() => {
        if (next?.ready === ready) next = null
        return null
      })
      next = { index, ready }
    })
  }

  async function open(index = 0): Promise<CachedChapter> {
    if (!Number.isSafeInteger(index) || index < 0) throw new RangeError('unknown-chapter')
    const ticket = ++generation
    opening = true
    cancelIdle?.()
    cancelIdle = null
    try {
      if (index !== current?.value.index && index !== next?.index) next = null
      const cached = current?.value.index === index ? current : next?.index === index ? await next.ready : null
      if (ticket !== generation) throw new Error('chapter-superseded')
      const raw = cached ? await cached.refresh() : await library.openChapter(index)
      if (ticket !== generation) {
        if (raw) discard(raw)
        throw new Error('chapter-superseded')
      }
      if (raw) {
        next = null
        current = decode(raw, index)
      } else if (cached) {
        if (current !== cached) next = null
        current = cached
      } else {
        throw new Error('missing-chapter')
      }
      return current.value
    } catch (error) {
      if (ticket === generation) clear()
      throw error
    } finally {
      if (ticket === generation) opening = false
    }
  }

  return { open, prefetch, clear }
}
