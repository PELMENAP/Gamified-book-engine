import type { Pace, ReaderSettings } from '@gbe/format'
import type { RenderedChapter } from './render.ts'

export interface PacingState {
  effectivePace: Pace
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
  reducedMotion?: boolean
  doc?: Document
  onStateChange?: (state: PacingState) => void
}

export interface PacingController {
  getState(): PacingState
  advance(): boolean
  retreat(): boolean
  setReaderSetting(setting: ReaderSettings['pacing']): void
  bindInputs(target: EventTarget): () => void
}

interface TempoSpanWords {
  span: HTMLElement
  words: HTMLElement[]
}

const SWIPE_THRESHOLD_PX = 36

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
  const stack: Node[] = Array.from(block.childNodes)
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
  let effectivePace = resolveEffectivePace(readerSetting, options.scenePace)
  let revealedBlocks = effectivePace === 'flow' ? rendered.blocks.length : Math.min(1, rendered.blocks.length)
  let tempoWordsRevealed = 0
  const preparedTempo = new Map<number, TempoSpanWords[]>()

  const getTempoForBlock = (blockIndex: number): TempoSpanWords[] => {
    if (reducedMotion || effectivePace === 'flow') return []
    const existing = preparedTempo.get(blockIndex)
    if (existing !== undefined) return existing
    const block = rendered.blocks[blockIndex]
    if (block === undefined) return []
    const spans = collectTempoSpans(block).map((span) => splitTempoSpan(doc, span))
    preparedTempo.set(blockIndex, spans)
    return spans
  }

  const countWords = (entries: readonly TempoSpanWords[]): number => {
    let total = 0
    for (let i = 0; i < entries.length; i++) total += entries[i]?.words.length ?? 0
    return total
  }

  const applyClasses = (): void => {
    const total = rendered.blocks.length
    const currentIndex = Math.max(0, revealedBlocks - 1)
    for (let i = 0; i < total; i++) {
      const el = rendered.blocks[i]
      if (el === undefined) continue
      if (effectivePace === 'flow') {
        el.classList.add('is-revealed')
        el.classList.remove('is-current')
        for (const span of collectTempoSpans(el)) span.classList.add('is-tempo-complete')
      } else {
        if (i < revealedBlocks) el.classList.add('is-revealed')
        else el.classList.remove('is-revealed')
        if (i === currentIndex) el.classList.add('is-current')
        else el.classList.remove('is-current')
        if (reducedMotion) {
          for (const span of collectTempoSpans(el)) span.classList.add('is-tempo-complete')
        }
      }
    }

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
    const activeEntries = !reducedMotion && effectivePace !== 'flow' && rendered.blocks.length > 0 ? getTempoForBlock(currentIndex) : []
    const tempoWordsTotal = countWords(activeEntries)
    return {
      effectivePace,
      revealedBlocks,
      totalBlocks: rendered.blocks.length,
      tempoActive: tempoWordsTotal > 0 && tempoWordsRevealed < tempoWordsTotal,
      tempoWordsRevealed: Math.min(tempoWordsRevealed, tempoWordsTotal),
      tempoWordsTotal,
    }
  }

  const emit = (): void => {
    applyClasses()
    options.onStateChange?.(getState())
  }

  const initBlockTempo = (blockIndex: number): void => {
    const entries = getTempoForBlock(blockIndex)
    const total = countWords(entries)
    tempoWordsRevealed = total > 0 ? 1 : 0
  }

  if (effectivePace !== 'flow' && rendered.blocks.length > 0) {
    initBlockTempo(0)
  }
  applyClasses()

  const advance = (): boolean => {
    if (effectivePace === 'flow') return false
    const total = rendered.blocks.length
    if (total === 0) return false
    const currentIndex = revealedBlocks - 1
    const entries = getTempoForBlock(currentIndex)
    const wordTotal = countWords(entries)
    if (wordTotal > 0 && tempoWordsRevealed < wordTotal) {
      tempoWordsRevealed++
      emit()
      return true
    }
    if (revealedBlocks < total) {
      revealedBlocks++
      initBlockTempo(revealedBlocks - 1)
      emit()
      return true
    }
    return false
  }

  const retreat = (): boolean => {
    if (effectivePace === 'flow') return false
    const total = rendered.blocks.length
    if (total === 0) return false
    const currentIndex = revealedBlocks - 1
    const entries = getTempoForBlock(currentIndex)
    const wordTotal = countWords(entries)
    if (wordTotal > 0 && tempoWordsRevealed > 1) {
      tempoWordsRevealed--
      emit()
      return true
    }
    if (revealedBlocks > 1) {
      revealedBlocks--
      const prevEntries = getTempoForBlock(revealedBlocks - 1)
      tempoWordsRevealed = countWords(prevEntries)
      emit()
      return true
    }
    return false
  }

  const setReaderSetting = (setting: ReaderSettings['pacing']): void => {
    readerSetting = setting
    effectivePace = resolveEffectivePace(readerSetting, options.scenePace)
    if (effectivePace === 'flow') {
      revealedBlocks = rendered.blocks.length
      tempoWordsRevealed = 0
    } else if (revealedBlocks === 0 && rendered.blocks.length > 0) {
      revealedBlocks = 1
      initBlockTempo(0)
    } else if (revealedBlocks > rendered.blocks.length) {
      revealedBlocks = rendered.blocks.length
    }
    emit()
  }

  const bindInputs = (target: EventTarget): (() => void) => {
    let touchStartY = 0
    const onKeyDown = (event: Event): void => {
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
    const onClick = (): void => {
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

  return { getState, advance, retreat, setReaderSetting, bindInputs }
}
