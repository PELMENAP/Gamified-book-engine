import { describe, expect, it } from 'vitest'
import { IR_FORMAT, OP_TRUE, SEASON_WINTER, SOURCE_FORMAT } from '@gbe/format'
import type { CompiledChapter, DeckSource, ReaderSnapshot } from '@gbe/format'
import {
  buildAtlasEntries,
  buildMotifIndex,
  collectPresentationClasses,
  createResolvedChapter,
  findPreviousMotifOccurrence,
  resolve,
  SIMPLIFY_VOICES_CLASS,
} from '../src/index.ts'

function makeDeck(): DeckSource {
  return {
    format: SOURCE_FORMAT,
    availableByPart: { '01': 8 },
    cards: [
      {
        id: 'v1',
        group: 'view',
        affectsText: false,
        unlockPart: 1,
        excludes: [],
        title: { ru: 'V1' },
        blurb: { ru: 'V1' },
        preview: '',
        presentationClass: 'card-faces',
        audioBus: null,
      },
      {
        id: 'v2',
        group: 'view',
        affectsText: false,
        unlockPart: 1,
        excludes: [],
        title: { ru: 'V2' },
        blurb: { ru: 'V2' },
        preview: '',
        presentationClass: 'card-voices',
        audioBus: null,
      },
      {
        id: 'v3',
        group: 'view',
        affectsText: false,
        unlockPart: 1,
        excludes: [],
        title: { ru: 'V3' },
        blurb: { ru: 'V3' },
        preview: '',
        presentationClass: 'card-threads',
        audioBus: null,
      },
      {
        id: 'v4',
        group: 'view',
        affectsText: false,
        unlockPart: 1,
        excludes: [],
        title: { ru: 'V4' },
        blurb: { ru: 'V4' },
        preview: '',
        presentationClass: 'card-atlas',
        audioBus: null,
      },
      {
        id: 'v5',
        group: 'view',
        affectsText: false,
        unlockPart: 1,
        excludes: [],
        title: { ru: 'V5' },
        blurb: { ru: 'V5' },
        preview: '',
        presentationClass: 'card-voices',
        audioBus: null,
      },
    ],
  }
}

function makeChapter(): CompiledChapter {
  return {
    format: IR_FORMAT,
    chapterId: 'ch01',
    contentVersion: 1,
    strings: ['спокойно', 'напряжённо', 'Первый абзац.', 'Второй абзац.', 'Скрытый абзац.', 'Третий абзац.'],
    exprs: [new Int16Array([OP_TRUE])],
    scenes: [
      { id: 'ch01.s01', firstBlock: 0, blockCount: 2, pov: 0, mood: 0, pace: 'para', themes: 0b01, decay: { kind: 'none' } },
      { id: 'ch01.s02', firstBlock: 2, blockCount: 1, pov: 1, mood: 1, pace: 'flow', themes: 0, decay: { kind: 'none' } },
      { id: 'ch01.s03', firstBlock: 3, blockCount: 1, pov: 1, mood: 1, pace: 'para', themes: 0b11, decay: { kind: 'none' } },
    ],
    blocks: [
      { id: 'aa01', index: 0, kind: 'line', core: true, optional: false, speaker: 0, themes: 0b01, wordCount: 2, runs: [{ text: 2 }] },
      { id: 'aa02', index: 1, kind: 'line', core: true, optional: false, speaker: 1, themes: 0b10, wordCount: 2, runs: [{ text: 3 }] },
      { id: 'aa03', index: 2, kind: 'p', core: false, optional: true, themes: 0b01, wordCount: 2, runs: [{ text: 4 }] },
      { id: 'aa04', index: 3, kind: 'line', core: true, optional: false, speaker: 1, themes: 0b11, wordCount: 2, runs: [{ text: 5 }] },
    ],
    mods: [],
    cues: [],
  }
}

function makeSnapshot(cardsMask: number): ReaderSnapshot {
  return {
    cards: cardsMask,
    laws: new Uint8Array(0),
    time: { night: false, season: SEASON_WINTER },
    runN: 1,
    locale: 'ru',
    seen: new Set(),
    marked: new Set(),
    facts: new Map(),
    copied: new Set(),
    decayStages: new Uint8Array(4),
    glossaryStage: 0,
  }
}

function dumpText(resolved: ReturnType<typeof createResolvedChapter>): string[] {
  const out: string[] = []
  for (let i = 0; i < resolved.blockCount; i++) {
    const block = resolved.blocks[i]
    if (block === undefined) continue
    let text = ''
    for (let j = 0; j < block.runCount; j++) text += resolved.runs[block.runStart + j]?.text ?? ''
    out.push(`${block.id}:${text}`)
  }
  return out
}

describe('core presentation helpers', () => {
  it('collects deduplicated sorted classes and preserves voices class when simplifyVoices is true', () => {
    const deck = makeDeck()
    expect(collectPresentationClasses(deck, ['v2', 'v5', 'v1', 'v4', 'v3'])).toEqual([
      'card-atlas',
      'card-faces',
      'card-threads',
      'card-voices',
    ])

    const simplified = collectPresentationClasses(deck, ['v2'], { simplifyVoices: true })
    expect(simplified).toContain('card-voices')
    expect(simplified).toContain(SIMPLIFY_VOICES_CLASS)
  })

  it('keeps resolved text byte-identical across all presentation card subsets', () => {
    const chapter = makeChapter()
    const base = createResolvedChapter()
    resolve(chapter, makeSnapshot(0), base)
    const baselineText = dumpText(base)

    for (let mask = 1; mask < 16; mask++) {
      const next = createResolvedChapter()
      resolve(chapter, makeSnapshot(mask), next)
      expect(dumpText(next)).toEqual(baselineText)
      expect(next.rootClasses).toEqual([])
    }
  })

  it('builds motif index over surviving blocks and finds nearest earlier occurrence', () => {
    const chapter = makeChapter()
    chapter.mods.push({
      layer: 'card',
      priority: 0,
      when: 0,
      op: 'remove',
      target: 'aa03',
    })
    const resolved = createResolvedChapter()
    resolve(chapter, makeSnapshot(0), resolved)

    const index = buildMotifIndex(chapter, resolved)
    expect(findPreviousMotifOccurrence(index, 0, 0)).toBeNull()
    expect(findPreviousMotifOccurrence(index, 0, 2)).toEqual({ blockIndex: 0, blockId: 'aa01' })
    expect(findPreviousMotifOccurrence(index, 1, 1)).toBeNull()
    expect(findPreviousMotifOccurrence(index, 1, 2)).toEqual({ blockIndex: 1, blockId: 'aa02' })
    expect(findPreviousMotifOccurrence(index, -1, 2)).toBeNull()
    expect(findPreviousMotifOccurrence(index, 99, 2)).toBeNull()
  })

  it('builds atlas entries from surviving blocks and omits empty scenes', () => {
    const chapter = makeChapter()
    chapter.mods.push({
      layer: 'card',
      priority: 0,
      when: 0,
      op: 'remove',
      target: 'aa03',
    })
    const resolved = createResolvedChapter()
    resolve(chapter, makeSnapshot(0), resolved)

    const entries = buildAtlasEntries(chapter, resolved, { speakers: ['Анна', 'Борис'] })
    expect(entries).toHaveLength(2)
    expect(entries[0]?.sceneId).toBe('ch01.s01')
    expect(entries[0]?.povLabel).toBe('Анна')
    expect(entries[0]?.participantLabels).toEqual(['Анна', 'Борис'])
    expect(entries[0]?.moodLabel).toBe('спокойно')
    expect(entries[1]?.sceneId).toBe('ch01.s03')
    expect(entries[1]?.firstVisibleBlockId).toBe('aa04')
    expect(entries[1]?.participantLabels).toEqual(['Борис'])
  })
})
