import type { BlockId, Pace, ReaderSettings } from '@gbe/format'
import type { RenderedChapter } from './render.ts'

export interface PacingState {
  effectivePace: Pace
  flowStart?: number
  revealedBlocks: number
  totalBlocks: number
  tempoActive: boolean
  tempoWordsRevealed: number
  tempoWordsTotal: number
}

export interface PacingControllerOptions {
  rendered: RenderedChapter
  readerSetting: ReaderSettings['pacing']
  scenePace: Pace
  blockPaces?: readonly Pace[]
  initialBlockId?: BlockId | null
  initialTempoWords?: number
  reducedMotion?: boolean
  doc?: Document
  onStateChange?: (state: PacingState) => void
}

export interface PacingController {
  getState(): PacingState
  advance(): boolean
  retreat(): boolean
  setVisibleRange(first: number, last: number): void
  setReaderSetting(setting: ReaderSettings['pacing']): void
  bindInputs(target: EventTarget): () => void
}

interface TempoSpanWords {
  span: HTMLElement
  words: HTMLElement[]
}

const SWIPE_THRESHOLD_PX = 36
const NO_TEMPO: readonly TempoSpanWords[] = []

export function resolveEffectivePace(readerSetting: ReaderSettings['pacing'], scenePace: Pace): Pace {
  if (readerSetting === 'flow') return 'flow'
  if (readerSetting === 'para') return 'para'
  return scenePace
}

function detectReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function collectTempoSpans(block: HTMLElement): HTMLElement[] {
  const found: HTMLElement[] = []
  const stack: Node[] = Array.from(block.childNodes).reverse()
  while (stack.length > 0) {
    const node = stack.pop()
    if (node === undefined || node.nodeType !== 1) continue
    const el = node as HTMLElement
    if (el.classList.contains('gbe-tempo')) {
      found.push(el)
    } else {
      for (let i = el.childNodes.length - 1; i >= 0; i--) {
        const child = el.childNodes[i]
        if (child !== undefined) stack.push(child)
      }
    }
  }
  return found
}

function splitTempoSpan(doc: Document, span: HTMLElement): TempoSpanWords {
  const text = span.textContent ?? ''
  span.replaceChildren()
  const words: HTMLElement[] = []
  let i = 0
  while (i < text.length) {
    let wsEnd = i
    while (wsEnd < text.length && (text.charAt(wsEnd) === ' ' || text.charAt(wsEnd) === '\t' || text.charAt(wsEnd) === '\n')) {
      wsEnd++
    }
    if (wsEnd > i) {
      span.appendChild(doc.createTextNode(text.slice(i, wsEnd)))
      i = wsEnd
      continue
    }
    let wordEnd = i
    while (wordEnd < text.length && text.charAt(wordEnd) !== ' ' && text.charAt(wordEnd) !== '\t' && text.charAt(wordEnd) !== '\n') {
      wordEnd++
    }
    const wordEl = doc.createElement('span')
    wordEl.className = 'gbe-w'
    wordEl.appendChild(doc.createTextNode(text.slice(i, wordEnd)))
    span.appendChild(wordEl)
    words.push(wordEl)
    i = wordEnd
  }
  return { span, words }
}

export function createPacingController(options: PacingControllerOptions): PacingController {
  const { rendered } = options
  const doc = options.doc ?? document
  const reducedMotion = options.reducedMotion ?? detectReducedMotion()
  let readerSetting = options.readerSetting
  const paceAt = (index: number): Pace => {
    const scene = options.blockPaces?.[index] ?? options.scenePace
    if (readerSetting === 'authored' && options.blockPaces && scene === 'flow' && !reducedMotion &&
        rendered.blocks[index]?.classList.contains('gbe-has-tempo')) return 'word'
    return resolveEffectivePace(readerSetting, scene)
  }
  const initialIndex = options.initialBlockId == null ? -1 : rendered.blockIds.indexOf(options.initialBlockId)
  let cursor = Math.max(0, initialIndex)
  let effectivePace = paceAt(cursor)
  let revealedBlocks = 0
  let flowStart = 0
  let visibleFirst = -1
  let visibleLast = -1
  let lastPaced = -1
  let lastWords = 1
  let tempoWordsRevealed = 0
  const preparedTempo = new Map<number, TempoSpanWords[]>()

  const setVisibleRange = (first: number, last: number): void => {
    visibleFirst = first
    visibleLast = last
    if (effectivePace !== 'flow' || last < flowStart || first >= revealedBlocks) return
    if (cursor < first || cursor > last) cursor = Math.max(flowStart, first)
  }

  const getTempoForBlock = (blockIndex: number): readonly TempoSpanWords[] => {
    if (reducedMotion || effectivePace === 'flow') return NO_TEMPO
    const existing = preparedTempo.get(blockIndex)
    if (existing !== undefined) return existing
    const block = rendered.blocks[blockIndex]
    if (block === undefined) return NO_TEMPO
    const spans = collectTempoSpans(block).map((span) => splitTempoSpan(doc, span))
    preparedTempo.set(blockIndex, spans)
    return spans
  }

  const countWords = (entries: readonly TempoSpanWords[]): number => {
    let total = 0
    for (let i = 0; i < entries.length; i++) total += entries[i]?.words.length ?? 0
    return total
  }

  let paintedCount = -1
  let paintedCurrent = -1
  const applyClasses = (): void => {
    const total = rendered.blocks.length
    const currentIndex = effectivePace === 'flow' ? -1 : revealedBlocks - 1
    if (rendered.virtualized && (cursor < rendered.mountedStart || cursor >= rendered.mountedEnd)) {
      rendered.mountWindow(cursor)
    }
    const first = paintedCount < 0 ? 0 : Math.max(0, Math.min(paintedCount, revealedBlocks) - 1)
    const end = paintedCount < 0 ? total : Math.max(paintedCount, revealedBlocks)
    for (let i = first; i < end; i++) {
      const el = rendered.blocks[i]
      if (el === undefined) continue
      if (i < revealedBlocks) el.classList.add('is-revealed')
      else el.classList.remove('is-revealed')
      if (i === currentIndex) el.classList.add('is-current')
      else el.classList.remove('is-current')
      if ((paintedCount < 0 && reducedMotion) ||
          (effectivePace === 'flow' && i < revealedBlocks && (paintedCount < 0 || i >= paintedCount || i === paintedCurrent))) {
        for (const span of collectTempoSpans(el)) span.classList.add('is-tempo-complete')
      }
    }
    paintedCount = revealedBlocks
    paintedCurrent = currentIndex

    if (!reducedMotion && effectivePace !== 'flow' && total > 0) {
      const activeEntries = getTempoForBlock(currentIndex)
      let seen = 0
      for (let i = 0; i < activeEntries.length; i++) {
        const entry = activeEntries[i]
        if (entry === undefined) continue
        let spanComplete = true
        for (let j = 0; j < entry.words.length; j++) {
          const wordEl = entry.words[j]
          if (wordEl === undefined) continue
          if (seen < tempoWordsRevealed) {
            wordEl.classList.add('is-revealed')
          } else {
            wordEl.classList.remove('is-revealed')
            spanComplete = false
          }
          seen++
        }
        if (spanComplete) entry.span.classList.add('is-tempo-complete')
        else entry.span.classList.remove('is-tempo-complete')
      }
    }
  }

  const getState = (): PacingState => {
    const currentIndex = Math.max(0, revealedBlocks - 1)
    const activeEntries = getTempoForBlock(currentIndex)
    const tempoWordsTotal = countWords(activeEntries)
    const state: PacingState = {
      effectivePace,
      revealedBlocks,
      totalBlocks: rendered.blocks.length,
      tempoActive: tempoWordsTotal > 0 && tempoWordsRevealed < tempoWordsTotal,
      tempoWordsRevealed: Math.min(tempoWordsRevealed, tempoWordsTotal),
      tempoWordsTotal,
    }
    if (effectivePace === 'flow' && flowStart > 0) state.flowStart = flowStart
    return state
  }

  const emit = (): void => {
    applyClasses()
    options.onStateChange?.(getState())
  }

  const enter = (index: number, words = 1): void => {
    cursor = index
    effectivePace = paceAt(index)
    revealedBlocks = Math.min(rendered.blocks.length, index + 1)
    flowStart = index
    if (effectivePace === 'flow') {
      tempoWordsRevealed = 0
      if (readerSetting === 'flow' || !options.blockPaces) {
        flowStart = 0
        revealedBlocks = rendered.blocks.length
      } else {
        while (flowStart > 0 && paceAt(flowStart - 1) === 'flow') flowStart--
        while (revealedBlocks < rendered.blocks.length && paceAt(revealedBlocks) === 'flow') revealedBlocks++
      }
      return
    }
    const entries = getTempoForBlock(index)
    const total = countWords(entries)
    tempoWordsRevealed = Math.min(total, Number.isSafeInteger(words) ? Math.max(1, words) : 1)
  }

  enter(cursor, initialIndex < 0 ? 1 : options.initialTempoWords)
  applyClasses()

  const advance = (): boolean => {
    const total = rendered.blocks.length
    if (total === 0) return false
    if (effectivePace === 'flow') {
      if (visibleLast >= 0 && visibleLast < revealedBlocks) return false
    } else if (tempoWordsRevealed < countWords(getTempoForBlock(cursor))) {
      tempoWordsRevealed++
      emit()
      return true
    }
    if (revealedBlocks < total) {
      enter(revealedBlocks)
      emit()
      return true
    }
    return false
  }

  const retreat = (): boolean => {
    if (effectivePace === 'flow') {
      if (visibleLast >= 0 && visibleFirst >= flowStart) return false
    } else if (tempoWordsRevealed > 1) {
      tempoWordsRevealed--
      emit()
      return true
    }
    if (flowStart > 0) {
      enter(flowStart - 1, Number.MAX_SAFE_INTEGER)
      emit()
      return true
    }
    return false
  }

  const setReaderSetting = (setting: ReaderSettings['pacing']): void => {
    if (setting === readerSetting) return
    if (effectivePace !== 'flow') {
      lastPaced = cursor
      lastWords = tempoWordsRevealed
    }
    readerSetting = setting
    enter(cursor, cursor === lastPaced ? lastWords : 1)
    emit()
  }

  const bindInputs = (target: EventTarget): (() => void) => {
    let touchStartY = 0
    const fromControl = (event: Event): boolean => {
      const source = event.target as HTMLElement | null
      return event.defaultPrevented || !!source?.closest?.('button, a, input, select, textarea, summary, [role="button"], [contenteditable]')
    }
    const onKeyDown = (event: Event): void => {
      if (fromControl(event)) return
      const key = (event as KeyboardEvent).key
      if (key === 'ArrowDown' || key === 'PageDown' || key === ' ' || key === 'Enter') {
        if (advance()) event.preventDefault()
      } else if (key === 'ArrowUp' || key === 'PageUp') {
        if (retreat()) event.preventDefault()
      }
    }
    const onWheel = (event: Event): void => {
      const deltaY = (event as WheelEvent).deltaY
      if (deltaY > 0) advance()
      else if (deltaY < 0) retreat()
    }
    const onClick = (event: Event): void => {
      if (fromControl(event) || (typeof window !== 'undefined' && window.getSelection?.()?.isCollapsed === false)) return
      advance()
    }
    const onTouchStart = (event: Event): void => {
      const touch = (event as TouchEvent).touches?.[0]
      if (touch !== undefined) touchStartY = touch.clientY
    }
    const onTouchEnd = (event: Event): void => {
      const touch = (event as TouchEvent).changedTouches?.[0]
      if (touch === undefined) return
      const delta = touchStartY - touch.clientY
      if (delta > SWIPE_THRESHOLD_PX) advance()
      else if (delta < -SWIPE_THRESHOLD_PX) retreat()
    }

    target.addEventListener('keydown', onKeyDown)
    target.addEventListener('wheel', onWheel)
    target.addEventListener('click', onClick)
    target.addEventListener('touchstart', onTouchStart)
    target.addEventListener('touchend', onTouchEnd)

    return () => {
      target.removeEventListener('keydown', onKeyDown)
      target.removeEventListener('wheel', onWheel)
      target.removeEventListener('click', onClick)
      target.removeEventListener('touchstart', onTouchStart)
      target.removeEventListener('touchend', onTouchEnd)
    }
  }

  return { getState, advance, retreat, setReaderSetting, setVisibleRange, bindInputs }
}
