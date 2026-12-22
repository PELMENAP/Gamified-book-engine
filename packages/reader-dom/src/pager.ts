import type { BlockId } from '@gbe/format'
import type { PacingController } from './pacing.ts'
import type { RenderedChapter } from './render.ts'

export interface PagerState {
  page: number
  pageCount: number
  finished: boolean
}

export interface PagerOptions {
  rendered: RenderedChapter
  pacing: PacingController
  keepOnEveryPage: string
  reservedHeight(): number
  onChange(state: PagerState): void
}

export interface Pager {
  getState(): PagerState
  next(): boolean
  previous(): boolean
  show(blockIndex: number): void
  sync(): void
  refresh(): void
  firstBlock(): BlockId | null
  bindInputs(host: HTMLElement): () => void
  dispose(): void
}

export interface WheelGesture {
  accept(direction: number, timeMs: number): boolean
}

const MIN_PAGE_HEIGHT_PX = 160
const WHEEL_IDLE_MS = 220
const WHEEL_STEP_MS = 600
const SWIPE_PX = 40
const SWIPE_RATIO = 1.5
const BACK_ZONE = 0.25
const CONTROLS = 'button, a, input, select, textarea, summary, label, [role="button"], [contenteditable]'
const PANELS = 'details[open], textarea, select, dialog'

export function createWheelGesture(): WheelGesture {
  let lastEvent = Number.NEGATIVE_INFINITY
  let lastStep = Number.NEGATIVE_INFINITY
  let lastDirection = 0
  return {
    accept(direction, timeMs) {
      const continued = timeMs - lastEvent < WHEEL_IDLE_MS && direction === lastDirection
      lastEvent = timeMs
      lastDirection = direction
      if (direction === 0 || continued || timeMs - lastStep < WHEEL_STEP_MS) return false
      lastStep = timeMs
      return true
    },
  }
}

export function splitPages(
  tops: ArrayLike<number>, bottoms: ArrayLike<number>, headings: ArrayLike<number>, height: number,
): number[] {
  const starts: number[] = []
  let start = 0
  while (start < tops.length) {
    starts.push(start)
    const limit = (tops[start] ?? 0) + height
    let end = start + 1
    while (end < tops.length && (bottoms[end] ?? 0) <= limit) end++
    while (end < tops.length && end - 1 > start && headings[end - 1]) end--
    start = end
  }
  return starts.length > 0 ? starts : [0]
}

export function createPager(options: PagerOptions): Pager {
  const { rendered, pacing, onChange } = options
  const { container } = rendered
  const doc = container.ownerDocument
  const view = doc.defaultView
  const blockAt = new Map<Element, number>()
  for (const [index, block] of rendered.blocks.entries()) blockAt.set(block, index)
  const events = new AbortController()
  const { signal } = events
  let items: HTMLElement[] = []
  let starts: number[] = [0]
  let page = 0
  let anchor: HTMLElement | null = null
  let width = 0
  let height = 0
  let frame = 0

  const pageEnd = (index: number): number => starts[index + 1] ?? items.length

  const edgeBlock = (step: 1 | -1): number => {
    const from = starts[page] ?? 0
    const end = pageEnd(page)
    for (let i = step > 0 ? from : end - 1; i >= from && i < end; i += step) {
      const item = items[i]
      const block = item === undefined ? undefined : blockAt.get(item)
      if (block !== undefined) return block
    }
    return -1
  }

  const getState = (): PagerState => {
    const state = pacing.getState()
    return {
      page,
      pageCount: starts.length,
      finished: page === starts.length - 1 && !state.tempoActive && state.revealedBlocks >= state.totalBlocks,
    }
  }

  const paintWaiting = (): void => {
    const revealed = pacing.getState().revealedBlocks
    let waiting = false
    for (let i = starts[page] ?? 0; i < pageEnd(page); i++) {
      const item = items[i]
      if (item === undefined) continue
      const block = blockAt.get(item)
      if (block !== undefined) waiting = block >= revealed
      item.classList.toggle('is-waiting', waiting)
    }
  }

  const sync = (): void => {
    paintWaiting()
    onChange(getState())
  }

  const visibleRange = (): void => {
    const first = edgeBlock(1)
    if (first >= 0) pacing.setVisibleRange(first, edgeBlock(-1))
  }

  const setPage = (index: number, direction: number): void => {
    for (let i = starts[page] ?? 0; i < pageEnd(page); i++) items[i]?.classList.add('is-off-page')
    page = index
    anchor = items[starts[page] ?? 0] ?? null
    container.classList.toggle('is-turning-back', direction < 0)
    for (let i = starts[page] ?? 0; i < pageEnd(page); i++) {
      items[i]?.classList.toggle('is-entering', direction !== 0)
      items[i]?.classList.remove('is-off-page')
    }
    view?.scrollTo({ top: 0, behavior: 'instant' })
    visibleRange()
    const first = edgeBlock(1)
    if (first >= 0 && pacing.getState().revealedBlocks <= first) pacing.advance()
    sync()
  }

  const paginate = (): void => {
    const previous = Math.max(0, anchor === null ? starts[page] ?? 0 : items.indexOf(anchor))
    items = []
    for (const child of container.children) {
      const item = child as HTMLElement
      if (item.matches(options.keepOnEveryPage)) continue
      item.classList.remove('is-off-page')
      items.push(item)
    }
    if (anchor === null || !items.includes(anchor)) anchor = items[Math.min(previous, items.length - 1)] ?? null
    const count = items.length
    const tops = new Float64Array(count)
    const bottoms = new Float64Array(count)
    const headings = new Uint8Array(count)
    const scrolled = view?.scrollY ?? 0
    for (let i = 0; i < count; i++) {
      const item = items[i]
      if (item === undefined) continue
      const rect = item.getBoundingClientRect()
      tops[i] = rect.top + scrolled
      bottoms[i] = rect.bottom + scrolled
      headings[i] = Number(item.tagName === 'H2')
    }
    width = doc.documentElement.clientWidth
    height = doc.documentElement.clientHeight
    const available = height - (tops[0] ?? 0) - options.reservedHeight()
    starts = splitPages(tops, bottoms, headings, Math.max(MIN_PAGE_HEIGHT_PX, available))
    const at = anchor === null ? 0 : items.indexOf(anchor)
    page = 0
    while (page + 1 < starts.length && (starts[page + 1] ?? 0) <= at) page++
    for (let i = 0; i < count; i++) {
      const hidden = i < (starts[page] ?? 0) || i >= pageEnd(page)
      items[i]?.classList.toggle('is-off-page', hidden)
    }
  }

  const refresh = (): void => {
    if (signal.aborted || !container.isConnected) return
    paginate()
    visibleRange()
    sync()
  }

  const schedule = (): void => {
    if (frame !== 0 || view === null) return
    frame = view.requestAnimationFrame(() => {
      frame = 0
      refresh()
    })
  }

  const show = (blockIndex: number): void => {
    const target = rendered.blocks[blockIndex]
    const at = target === undefined ? -1 : items.indexOf(target)
    if (at < 0) return
    let next = 0
    while (next + 1 < starts.length && (starts[next + 1] ?? 0) <= at) next++
    if (next !== page) setPage(next, 0)
    anchor = items[at] ?? null
  }

  const next = (): boolean => {
    const last = edgeBlock(-1)
    const state = pacing.getState()
    if (last >= 0 && (state.revealedBlocks <= last || (state.tempoActive && state.revealedBlocks - 1 === last))) {
      visibleRange()
      if (pacing.advance()) return true
    }
    if (page + 1 >= starts.length) return false
    setPage(page + 1, 1)
    return true
  }

  const previous = (): boolean => {
    if (page === 0) return false
    setPage(page - 1, -1)
    return true
  }

  const canScroll = (direction: number): boolean => {
    if (view === null) return false
    const room = doc.documentElement.scrollHeight - doc.documentElement.clientHeight
    return direction > 0 ? view.scrollY < room - 1 : view.scrollY > 1
  }

  const step = (direction: number): boolean => direction > 0 ? next() : previous()

  const bindInputs = (host: HTMLElement): (() => void) => {
    const inputs = new AbortController()
    const passive = { passive: true, signal: inputs.signal }
    const gesture = createWheelGesture()
    let touchX = 0
    let touchY = 0
    let roomDown = false
    let roomUp = false
    const fromControl = (event: Event): boolean =>
      event.defaultPrevented || (event.target instanceof Element && event.target.closest(CONTROLS) !== null)
    const inPanel = (event: Event): boolean =>
      event.target instanceof Element && event.target.closest(PANELS) !== null
    const inScroller = (event: Event): boolean => {
      let element = event.target instanceof Element ? event.target : null
      for (; element !== null && element !== doc.documentElement && element !== doc.body; element = element.parentElement) {
        if (element.scrollHeight <= element.clientHeight + 1) continue
        const overflow = view?.getComputedStyle(element).overflowY
        if (overflow === 'auto' || overflow === 'scroll' || element.tagName === 'TEXTAREA') return true
      }
      return false
    }
    const busy = (): boolean => host.getAttribute('aria-busy') === 'true'

    doc.addEventListener('keydown', event => {
      if (busy() || fromControl(event) || event.altKey || event.ctrlKey || event.metaKey) return
      const { key } = event
      const vertical = key === 'ArrowDown' ? 1 : key === 'ArrowUp' ? -1 : 0
      if (vertical !== 0 && canScroll(vertical)) return
      const direction = vertical || (
        key === 'ArrowRight' || key === 'PageDown' || key === 'Enter' || (key === ' ' && !event.shiftKey) ? 1
        : key === 'ArrowLeft' || key === 'PageUp' || key === ' ' ? -1 : 0)
      if (direction === 0) return
      event.preventDefault()
      if (!event.repeat) step(direction)
    }, { signal: inputs.signal })

    doc.addEventListener('wheel', event => {
      if (busy() || event.ctrlKey || inScroller(event)) return
      const direction = Math.sign(event.deltaY || event.deltaX)
      const scrolls = canScroll(direction)
      if (gesture.accept(direction, event.timeStamp) && !scrolls) step(direction)
    }, { passive: true, capture: true, signal: inputs.signal })

    host.addEventListener('click', event => {
      if (busy() || fromControl(event) || inPanel(event) || doc.getSelection()?.isCollapsed === false) return
      const box = host.getBoundingClientRect()
      step(event.clientX - box.left < box.width * BACK_ZONE ? -1 : 1)
    }, { signal: inputs.signal })

    host.addEventListener('touchstart', event => {
      const touch = event.touches[0]
      if (touch === undefined) return
      touchX = touch.clientX
      touchY = touch.clientY
      roomDown = canScroll(1)
      roomUp = canScroll(-1)
    }, passive)

    host.addEventListener('touchend', event => {
      const touch = event.changedTouches[0]
      if (touch === undefined || busy() || inPanel(event) || doc.getSelection()?.isCollapsed === false) return
      const x = touchX - touch.clientX
      const y = touchY - touch.clientY
      if (Math.abs(x) > SWIPE_PX && Math.abs(x) > Math.abs(y) * SWIPE_RATIO) step(x)
      else if (Math.abs(y) > SWIPE_PX && !(y > 0 ? roomDown : roomUp)) step(y)
    }, passive)

    return () => inputs.abort()
  }

  const mountWindow = rendered.mountWindow
  rendered.mountWindow = show
  container.classList.add('is-paged')
  const structure = new MutationObserver(schedule)
  structure.observe(container, { childList: true })
  view?.addEventListener('resize', () => {
    if (doc.documentElement.clientWidth !== width || doc.documentElement.clientHeight !== height) schedule()
  }, { signal })
  void doc.fonts?.ready.then(() => {
    if (!signal.aborted) schedule()
  })
  paginate()

  return {
    getState,
    next,
    previous,
    show,
    sync,
    refresh,
    firstBlock() {
      const index = edgeBlock(1)
      return index < 0 ? null : rendered.blockIds[index] ?? null
    },
    bindInputs,
    dispose() {
      events.abort()
      structure.disconnect()
      if (frame !== 0) view?.cancelAnimationFrame(frame)
      rendered.mountWindow = mountWindow
      container.classList.remove('is-paged', 'is-turning-back')
      for (const item of items) item.classList.remove('is-off-page', 'is-waiting', 'is-entering')
    },
  }
}
