import { describe, expect, it } from 'vitest'
import { IR_FORMAT, OP_TRUE } from '@gbe/format'
import type { CompiledChapter, ResolvedChapter } from '@gbe/format'
import { buildAtlasEntries, buildMotifIndex, SIMPLIFY_VOICES_CLASS } from '@gbe/core'
import {
  applyPresentationClasses,
  attachPresentationDecorations,
  renderChapter,
} from '../src/index.ts'
import { asDocument, asElement, FakeDocument, FakeElement } from './fake-dom.ts'

function makeFixture(): { chapter: CompiledChapter; resolved: ResolvedChapter } {
  const chapter: CompiledChapter = {
    format: IR_FORMAT,
    chapterId: 'ch01',
    contentVersion: 1,
    strings: ['тихо', 'вечер', 'Первая реплика.', 'Вторая реплика.', 'Третья реплика.'],
    exprs: [new Int16Array([OP_TRUE])],
    scenes: [
      { id: 'ch01.s01', firstBlock: 0, blockCount: 2, pov: 0, mood: 0, pace: 'para', themes: 1, decay: { kind: 'none' } },
      { id: 'ch01.s02', firstBlock: 2, blockCount: 1, pov: 1, mood: 1, pace: 'para', themes: 1, decay: { kind: 'none' } },
    ],
    blocks: [
      { id: 'b001', index: 0, kind: 'line', core: true, optional: false, speaker: 0, themes: 1, wordCount: 2, runs: [{ text: 2 }] },
      { id: 'b002', index: 1, kind: 'line', core: true, optional: false, speaker: 1, themes: 0, wordCount: 2, runs: [{ text: 3 }] },
      { id: 'b003', index: 2, kind: 'line', core: true, optional: false, speaker: 1, themes: 1, wordCount: 2, runs: [{ text: 4 }] },
    ],
    mods: [],
    cues: [],
  }
  const resolved: ResolvedChapter = {
    chapterId: 'ch01',
    blocks: [
      { id: 'b001', source: 0, kind: 'line', core: true, speaker: 0, runStart: 0, runCount: 1 },
      { id: 'b002', source: 1, kind: 'line', core: true, speaker: 1, runStart: 1, runCount: 1 },
      { id: 'b003', source: 2, kind: 'line', core: true, speaker: 1, runStart: 2, runCount: 1 },
    ],
    runs: [
      { text: 'Первая реплика.', word: -1, tempo: false, ghost: false },
      { text: 'Вторая реплика.', word: -1, tempo: false, ghost: false },
      { text: 'Третья реплика.', word: -1, tempo: false, ghost: false },
    ],
    blockCount: 3,
    runCount: 3,
    rootClasses: [],
    cues: [],
  }
  return { chapter, resolved }
}

function snapshotBlockTexts(rendered: ReturnType<typeof renderChapter>): string[] {
  return rendered.blocks.map((el) => el.textContent ?? '')
}

describe('reader-dom presentation decorations', () => {
  it('applies and removes managed presentation classes without clobbering unrelated classes', () => {
    const root = new FakeElement('html')
    root.classList.add('gbe-theme-dark', 'gbe-contrast-high')
    applyPresentationClasses(asElement(root), ['card-voices', 'card-faces'])
    expect(root.classList.contains('gbe-theme-dark')).toBe(true)
    expect(root.classList.contains('card-voices')).toBe(true)

    applyPresentationClasses(asElement(root), ['card-voices', SIMPLIFY_VOICES_CLASS])
    expect(root.classList.contains('gbe-theme-dark')).toBe(true)
    expect(root.classList.contains('card-faces')).toBe(false)
    expect(root.classList.contains('card-voices')).toBe(true)
    expect(root.classList.contains(SIMPLIFY_VOICES_CLASS)).toBe(true)
  })

  it('attaches faces, voices, threads, and atlas using text nodes only and disposes cleanly', () => {
    const doc = new FakeDocument()
    const container = new FakeElement('article')
    const { chapter, resolved } = makeFixture()
    const rendered = renderChapter(asElement(container), resolved, { doc: asDocument(doc) })
    const originalTexts = snapshotBlockTexts(rendered)

    const motifIndex = buildMotifIndex(chapter, resolved)
    const atlasEntries = buildAtlasEntries(chapter, resolved, { speakers: ['Анна', 'Борис'] })
    const jumped: string[] = []

    const handle = attachPresentationDecorations(asElement(container), rendered, {
      classes: ['card-faces', 'card-voices', 'card-threads', 'card-atlas'],
      faces: { enabled: true, speakerLabels: ['Анна', 'Борис'] },
      voices: { enabled: true },
      threads: {
        enabled: true,
        chapter,
        resolved,
        motifIndex,
        themeLabels: ['след'],
        onJump: (_el, blockId) => {
          jumped.push(blockId)
        },
      },
      atlas: { enabled: true, entries: atlasEntries },
      doc: asDocument(doc),
    })

    expect(container.classList.contains('card-faces')).toBe(true)
    expect(container.classList.contains('card-voices')).toBe(true)
    expect(container.children.filter((el) => el.tagName === 'ASIDE')).toHaveLength(2)

    const firstBlock = rendered.blocks[0] as unknown as FakeElement
    expect(firstBlock.getAttribute('data-voice-slot')).toBe('0')
    expect(firstBlock.classList.contains('gbe-voice-0')).toBe(true)
    expect(firstBlock.children[0]?.classList.contains('gbe-face')).toBe(true)
    expect(firstBlock.children[0]?.textContent).toBe('АН')
    expect(firstBlock.getAttribute('style')).toBeNull()

    const thirdBlock = rendered.blocks[2] as unknown as FakeElement
    const jumpButton = thirdBlock.children.find((el) => el.classList.contains('gbe-thread-jump'))
    expect(jumpButton).toBeDefined()
    jumpButton?.dispatch('click')
    expect(jumped).toEqual(['b001'])

    handle.dispose()
    expect(snapshotBlockTexts(rendered)).toEqual(originalTexts)
    expect(container.children.filter((el) => el.tagName === 'ASIDE')).toHaveLength(0)
    expect(container.classList.contains('card-faces')).toBe(false)
    expect(firstBlock.getAttribute('data-voice-slot')).toBeNull()
    expect(firstBlock.classList.contains('gbe-voice-0')).toBe(false)
    expect(thirdBlock.getAttribute('data-themes')).toBeNull()
    expect(thirdBlock.children.find((el) => el.classList.contains('gbe-thread-jump'))).toBeUndefined()
  })
})
