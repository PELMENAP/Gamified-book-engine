import {
  LAW_UNSET,
  LOG_FLAG_COPY,
  LOG_FLAG_HIGHLIGHT,
  LOG_FLAG_SEEN,
  SEASON_AUTUMN,
} from '@gbe/format'
import type { DeckSource, LawSource, ResolvedChapter } from '@gbe/format'
import { describe, expect, it } from 'vitest'
import { buildReaderSnapshot, createInitialSave, encodeChapterLog, resolveReadingPosition } from '../src/index.ts'

const DECK: DeckSource = {
  format: 1,
  availableByPart: { '01': 3 },
  cards: [
    {
      id: 'alpha',
      group: 'text',
      affectsText: true,
      unlockPart: 1,
      excludes: [],
      title: { ru: 'Alpha' },
      blurb: { ru: 'Alpha' },
      preview: 'p/a.bmd',
      presentationClass: null,
      audioBus: null,
    },
    {
      id: 'beta',
      group: 'text',
      affectsText: true,
      unlockPart: 1,
      excludes: [],
      title: { ru: 'Beta' },
      blurb: { ru: 'Beta' },
      preview: 'p/b.bmd',
      presentationClass: null,
      audioBus: null,
    },
    {
      id: 'gamma',
      group: 'view',
      affectsText: false,
      unlockPart: 1,
      excludes: [],
      title: { ru: 'Gamma' },
      blurb: { ru: 'Gamma' },
      preview: 'p/g.bmd',
      presentationClass: 'card-gamma',
      audioBus: null,
    },
  ],
}

const LAWS: readonly LawSource[] = [
  { id: 'axis', values: ['first', 'second'], title: { ru: 'Axis' } },
  { id: 'mode', values: ['calm', 'sharp'], title: { ru: 'Mode' } },
]

describe('buildReaderSnapshot', () => {
  it('builds a frozen snapshot mapping cards, laws, logs, highlights, facts, time and locale', () => {
    const save = createInitialSave('demo', 1, 'ru')
    save.runN = 2
    save.cardsByPart['01'] = ['alpha', 'gamma', 'unknown-card']
    save.laws['axis'] = 'second'
    save.facts['door'] = 'open'
    save.highlights.push({ block: 'a003', start: 0, end: 4 })
    save.chapters.push(
      encodeChapterLog('ch01', 1, ['a001', 'a002'], {
        dwellMs: new Uint32Array([100, 200]),
        visits: new Uint8Array([1, 2]),
        flags: new Uint8Array([LOG_FLAG_SEEN, LOG_FLAG_HIGHLIGHT | LOG_FLAG_COPY]),
        decayStage: new Uint8Array([0, 2]),
      }),
    )

    const time = { night: true, season: SEASON_AUTUMN }
    const snapshot = buildReaderSnapshot({
      save,
      partId: '01',
      chapterId: 'ch01',
      deck: DECK,
      laws: LAWS,
      blockIds: ['a001', 'a002', 'a003'],
      time,
      glossaryStage: 1,
    })

    expect(snapshot.cards).toBe((1 << 0) | (1 << 2))
    expect(Array.from(snapshot.laws)).toEqual([2, LAW_UNSET])
    expect(Array.from(snapshot.decayStages)).toEqual([0, 2, 0])
    expect(snapshot.seen.has('a001')).toBe(true)
    expect(snapshot.seen.has('a002')).toBe(false)
    expect(snapshot.marked.has('a002')).toBe(true)
    expect(snapshot.marked.has('a003')).toBe(true)
    expect(snapshot.copied.has('ch01')).toBe(true)
    expect(snapshot.facts.get('door')).toBe('open')
    expect(snapshot.runN).toBe(2)
    expect(snapshot.locale).toBe('ru')
    expect(snapshot.time).toEqual({ night: true, season: SEASON_AUTUMN })
    expect(snapshot.glossaryStage).toBe(1)

    save.facts['door'] = 'shut'
    save.laws['axis'] = 'first'
    save.settings.locale = 'en'
    time.night = false
    expect(snapshot.facts.get('door')).toBe('open')
    expect(snapshot.laws[0]).toBe(2)
    expect(snapshot.locale).toBe('ru')
    expect(snapshot.time.night).toBe(true)
  })
})

describe('resolveReadingPosition', () => {
  const makeResolved = (ids: readonly string[]): ResolvedChapter => ({
    chapterId: 'ch01',
    blocks: ids.map((id, index) => ({
      id,
      source: index,
      kind: 'p',
      core: false,
      speaker: -1,
      runStart: index,
      runCount: 1,
    })),
    runs: ids.map((id) => ({ text: id, word: -1, tempo: false, ghost: false })),
    blockCount: ids.length,
    runCount: ids.length,
    rootClasses: [],
    cues: [],
  })

  it('keeps offset on exact hit and falls back cleanly when blocks disappear', () => {
    const order = ['a001', 'a002', 'a003', 'a004']
    const resolved = makeResolved(['a001', 'a003'])

    expect(resolveReadingPosition({ block: 'a001', offset: 14 }, order, resolved)).toEqual({ block: 'a001', offset: 14 })
    expect(resolveReadingPosition({ block: 'a002', offset: 9 }, order, resolved)).toEqual({ block: 'a003', offset: 0 })
    expect(resolveReadingPosition({ block: 'a004', offset: 3 }, order, resolved)).toEqual({ block: 'a003', offset: 0 })
    expect(resolveReadingPosition({ block: 'gone', offset: 3 }, order, resolved)).toEqual({ block: 'a003', offset: 0 })
    expect(resolveReadingPosition(null, order, resolved)).toBeNull()
    expect(resolveReadingPosition({ block: 'a001', offset: 0 }, order, makeResolved([]))).toBeNull()
  })
})
