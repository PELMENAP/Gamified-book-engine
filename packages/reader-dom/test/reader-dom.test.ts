import type { ResolvedChapter } from '@gbe/format'
import { describe, expect, it, vi } from 'vitest'
import {
  attachScrollFrame,
  captureReadingPosition,
  createPacingController,
  createVisibilityObserver,
  DEFAULT_VIRTUALIZE_ABOVE_BLOCKS,
  detachScrollFrame,
  getScrollFrameState,
  renderChapter,
  resolveEffectivePace,
  restoreReadingPosition,
} from '../src/index.ts'
import type { VisibilitySample } from '../src/index.ts'
import { asDocument, asElement, FakeDocument, FakeElement, FakeEventTarget, FakeText } from './fake-dom.ts'

function makeChapter(count: number, rootClasses: string[] = []): ResolvedChapter {
  const blocks = []
  const runs = []
  for (let i = 0; i < count; i++) {
    blocks.push({
      id: `b${String(i).padStart(3, '0')}`,
      source: i,
      kind: 'p' as const,
      core: i === 0,
      speaker: i === 1 ? 0 : -1,
      runStart: i,
      runCount: 1,
    })
    runs.push({ text: `Абзац ${i}.`, word: -1, tempo: false, ghost: false })
  }
  return { chapterId: 'ch01', blocks, runs, blockCount: count, runCount: count, rootClasses, cues: [] }
}

describe('renderChapter', () => {
  it('renders via a single DocumentFragment with text nodes only and no inline styles', () => {
    const doc = new FakeDocument()
    const container = new FakeElement('div')
    const chapter: ResolvedChapter = {
      chapterId: 'ch01',
      blocks: [
        { id: 'a001', source: 0, kind: 'heading', core: true, speaker: -1, runStart: 0, runCount: 1 },
        { id: 'a002', source: 1, kind: 'p', core: false, speaker: -1, runStart: 1, runCount: 3 },
      ],
      runs: [
        { text: '<script>alert(1)</script>', word: -1, tempo: false, ghost: false },
        { text: 'ветер', word: 4, tempo: false, ghost: false },
        { text: 'три слова подряд', word: -1, tempo: true, ghost: false },
        { text: 'призрак', word: -1, tempo: false, ghost: true },
      ],
      blockCount: 2,
      runCount: 4,
      rootClasses: ['card-faces', 'card-voices'],
      cues: [],
    }

    const rendered = renderChapter(asElement(container), chapter, { doc: asDocument(doc) })
    expect(container.appendCalls).toBe(1)
    expect(container.classList.contains('card-faces')).toBe(true)
    expect(container.classList.contains('card-voices')).toBe(true)
    expect(rendered.virtualized).toBe(false)

    const heading = rendered.elementById.get('a001') as unknown as FakeElement
    expect(heading.tagName).toBe('H2')
    expect(heading.getAttribute('data-core')).toBe('true')
    expect(heading.attributes.has('style')).toBe(false)
    expect(heading.childNodes).toHaveLength(1)
    expect(heading.childNodes[0]).toBeInstanceOf(FakeText)
    expect(heading.textContent).toBe('<script>alert(1)</script>')

    const para = rendered.elementById.get('a002') as unknown as FakeElement
    const spans = para.children
    expect(spans.map((s) => s.className)).toEqual(['gbe-word', 'gbe-tempo', 'gbe-ghost'])
    expect(spans[0]?.getAttribute('data-word')).toBe('4')
    expect(spans.every((s) => !s.attributes.has('style'))).toBe(true)
  })

  it('enables virtualization only above virtualizeAboveBlocks and disables it in screenReaderMode', () => {
    const doc = new FakeDocument()
    const exact = renderChapter(asElement(new FakeElement('div')), makeChapter(DEFAULT_VIRTUALIZE_ABOVE_BLOCKS), {
      doc: asDocument(doc),
    })
    expect(exact.virtualized).toBe(false)

    const largeContainer = new FakeElement('div')
    const virtualized = renderChapter(asElement(largeContainer), makeChapter(DEFAULT_VIRTUALIZE_ABOVE_BLOCKS + 50), {
      doc: asDocument(doc),
      windowRadius: 10,
    })
    expect(virtualized.virtualized).toBe(true)
    expect(virtualized.mountedStart).toBe(0)
    expect(virtualized.mountedEnd).toBe(11)
    virtualized.mountWindow(200)
    expect(virtualized.mountedStart).toBe(190)
    expect(virtualized.mountedEnd).toBe(211)

    const sr = renderChapter(asElement(new FakeElement('div')), makeChapter(DEFAULT_VIRTUALIZE_ABOVE_BLOCKS + 50), {
      doc: asDocument(doc),
      screenReaderMode: true,
    })
    expect(sr.virtualized).toBe(false)
  })
})

describe('visibility observer and position restoration', () => {
  it('picks highest intersection ratio and degrades safely without IntersectionObserver', () => {
    const doc = new FakeDocument()
    const rendered = renderChapter(asElement(new FakeElement('div')), makeChapter(3), { doc: asDocument(doc) })

    const noop = createVisibilityObserver({ rendered, onChange: () => undefined })
    expect(noop.getSample()).toEqual({ primaryBlockId: null, primaryIndex: -1, visibleCount: 0 })
    noop.disconnect()

    let callback: ((entries: IntersectionObserverEntry[]) => void) | null = null
    class FakeIO {
      constructor(cb: (entries: IntersectionObserverEntry[]) => void) {
        callback = cb
      }
      observe(): void {}
      disconnect(): void {}
    }
    const samples: VisibilitySample[] = []
    const handle = createVisibilityObserver({
      rendered,
      ObserverCtor: FakeIO as unknown as typeof IntersectionObserver,
      onChange: (sample) => samples.push(sample),
    })
    const invoke = callback as ((entries: IntersectionObserverEntry[]) => void) | null
    invoke?.([
      { target: rendered.blocks[0]!, isIntersecting: true, intersectionRatio: 0.4 } as unknown as IntersectionObserverEntry,
      { target: rendered.blocks[1]!, isIntersecting: true, intersectionRatio: 0.8 } as unknown as IntersectionObserverEntry,
    ])
    expect(samples[0]).toEqual({ primaryBlockId: 'b001', primaryIndex: 1, visibleCount: 2 })
    handle.disconnect()
  })

  it('restores reading position after fonts.ready and falls back on disappeared blocks', async () => {
    const doc = new FakeDocument()
    const container = new FakeElement('div')
    container.rectTop = 0
    const chapter = makeChapter(4)
    const rendered = renderChapter(asElement(container), chapter, { doc: asDocument(doc) })
    rendered.blocks.forEach((el, idx) => {
      ;(el as unknown as FakeElement).rectTop = idx * 100
      ;(el as unknown as FakeElement).rectHeight = 100
    })

    const captured = captureReadingPosition(rendered, 125)
    expect(captured).toEqual({ block: 'b001', offset: 25 })

    let fontsResolved = false
    let resolveFonts: () => void = () => undefined
    const fontsReady = new Promise<void>((res) => {
      resolveFonts = () => {
        fontsResolved = true
        res()
      }
    })

    const restorePromise = restoreReadingPosition(asElement(container), rendered, captured, rendered.blockIds, chapter, {
      fontsReady,
    })
    expect(container.scrollToCalls).toHaveLength(0)
    resolveFonts()
    const restored = await restorePromise
    expect(fontsResolved).toBe(true)
    expect(restored).toEqual({ block: 'b001', offset: 25 })
    expect(container.scrollToCalls[0]).toEqual({ top: 125, behavior: 'instant' })

    const fallbackChapter = makeChapter(2)
    fallbackChapter.blocks[0]!.id = 'b000'
    fallbackChapter.blocks[1]!.id = 'b002'
    const fallbackContainer = new FakeElement('div')
    const fallbackRendered = renderChapter(asElement(fallbackContainer), fallbackChapter, { doc: asDocument(doc) })
    ;(fallbackRendered.blocks[0] as unknown as FakeElement).rectTop = 0
    ;(fallbackRendered.blocks[1] as unknown as FakeElement).rectTop = 100

    const fallback = await restoreReadingPosition(
      asElement(fallbackContainer),
      fallbackRendered,
      { block: 'b001', offset: 15 },
      ['b000', 'b001', 'b002', 'b003'],
      fallbackChapter,
      { fontsReady: Promise.resolve() },
    )
    expect(fallback).toEqual({ block: 'b002', offset: 0 })
    expect(fallbackContainer.scrollTop).toBe(100)
  })
})

describe('pacing controller and scroll-frame', () => {
  it('resolves all three reader pacing modes across scene paces', () => {
    expect(resolveEffectivePace('flow', 'para')).toBe('flow')
    expect(resolveEffectivePace('flow', 'word')).toBe('flow')
    expect(resolveEffectivePace('para', 'flow')).toBe('para')
    expect(resolveEffectivePace('para', 'word')).toBe('para')
    expect(resolveEffectivePace('authored', 'flow')).toBe('flow')
    expect(resolveEffectivePace('authored', 'para')).toBe('para')
    expect(resolveEffectivePace('authored', 'word')).toBe('word')
  })

  it('steps paragraphs and word spans strictly on reader input without timers', () => {
    const timeoutSpy = vi.spyOn(globalThis, 'setTimeout')
    const intervalSpy = vi.spyOn(globalThis, 'setInterval')
    try {
      const doc = new FakeDocument()
      const chapter: ResolvedChapter = {
        chapterId: 'ch01',
        blocks: [
          { id: 'b000', source: 0, kind: 'p', core: true, speaker: -1, runStart: 0, runCount: 1 },
          { id: 'b001', source: 1, kind: 'p', core: false, speaker: -1, runStart: 1, runCount: 1 },
        ],
        runs: [
          { text: 'один два три', word: -1, tempo: true, ghost: false },
          { text: 'Второй абзац.', word: -1, tempo: false, ghost: false },
        ],
        blockCount: 2,
        runCount: 2,
        rootClasses: [],
        cues: [],
      }
      const rendered = renderChapter(asElement(new FakeElement('div')), chapter, { doc: asDocument(doc) })
      const controller = createPacingController({
        rendered,
        readerSetting: 'authored',
        scenePace: 'word',
        reducedMotion: false,
        doc: asDocument(doc),
      })

      expect(controller.getState()).toMatchObject({
        effectivePace: 'word',
        revealedBlocks: 1,
        tempoActive: true,
        tempoWordsRevealed: 1,
        tempoWordsTotal: 3,
      })

      const target = new FakeEventTarget()
      const unbind = controller.bindInputs(target as unknown as EventTarget)
      target.dispatch('keydown', { key: 'ArrowDown' })
      expect(controller.getState().tempoWordsRevealed).toBe(2)
      target.dispatch('click')
      expect(controller.getState().tempoWordsRevealed).toBe(3)
      target.dispatch('wheel', { deltaY: 120 })
      expect(controller.getState().revealedBlocks).toBe(2)
      target.dispatch('keydown', { key: 'ArrowUp' })
      expect(controller.getState().revealedBlocks).toBe(1)
      unbind()

      expect(timeoutSpy).not.toHaveBeenCalled()
      expect(intervalSpy).not.toHaveBeenCalled()
    } finally {
      timeoutSpy.mockRestore()
      intervalSpy.mockRestore()
    }
  })

  it('shows word spans whole immediately under prefers-reduced-motion', () => {
    const doc = new FakeDocument()
    const chapter: ResolvedChapter = {
      chapterId: 'ch01',
      blocks: [{ id: 'b000', source: 0, kind: 'p', core: true, speaker: -1, runStart: 0, runCount: 1 }],
      runs: [{ text: 'один два три', word: -1, tempo: true, ghost: false }],
      blockCount: 1,
      runCount: 1,
      rootClasses: [],
      cues: [],
    }
    const rendered = renderChapter(asElement(new FakeElement('div')), chapter, { doc: asDocument(doc) })
    const controller = createPacingController({
      rendered,
      readerSetting: 'authored',
      scenePace: 'word',
      reducedMotion: true,
      doc: asDocument(doc),
    })
    expect(controller.getState().tempoWordsTotal).toBe(0)
    const span = (rendered.blocks[0] as unknown as FakeElement).children[0]
    expect(span?.classList.contains('is-tempo-complete')).toBe(true)
  })

  it('coalesces scroll bursts into one rAF callback with typed-array state', () => {
    const target = {
      scrollY: 0,
      listener: null as EventListener | null,
      addEventListener(_type: string, listener: EventListener) {
        this.listener = listener
      },
      removeEventListener() {
        this.listener = null
      },
    }
    let scheduled: FrameRequestCallback | null = null
    let scheduleCount = 0
    const samples: number[][] = []

    attachScrollFrame(
      target,
      (y, delta, velocity, ts) => samples.push([y, delta, velocity, ts]),
      (cb) => {
        scheduleCount++
        scheduled = cb
        return scheduleCount
      },
    )

    target.scrollY = 40
    target.listener?.({} as Event)
    target.scrollY = 100
    target.listener?.({} as Event)
    expect(scheduleCount).toBe(1)

    const runFrame = scheduled as FrameRequestCallback | null
    runFrame?.(20)
    expect(samples).toEqual([[100, 100, 0, 20]])
    target.scrollY = 200
    target.listener?.({} as Event)
    const runFrame2 = scheduled as FrameRequestCallback | null
    runFrame2?.(40)
    expect(samples[1]).toEqual([200, 100, 5, 40])
    expect(getScrollFrameState()[0]).toBe(200)
    detachScrollFrame()
  })
})
