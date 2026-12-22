import {
  COPY_THRESHOLD_CHARS, LOG_FLAG_COPY, LOG_FLAG_RETURN, LOG_FLAG_SEEN, LOG_TICK_MS,
} from '@gbe/format'
import type { Block, CompiledChapter, DecayRule, ReaderSnapshot, SaveFile } from '@gbe/format'
import { describe, expect, it } from 'vitest'
import {
  createChapterVisit, createInitialSave, createReadingTelemetry, decodeChapterLog, resolveReading, seenVersions,
} from '../src/index.ts'

const WORDS = 60
const strings = ['one two three', 'one two', 'one', Array.from({ length: WORDS }, () => 'word').join(' ')]

function chapterWith(decay: DecayRule, chapterId = 'ch01'): CompiledChapter {
  const blocks: Block[] = [
    { id: 'm001', index: 0, kind: 'p', core: false, optional: false, themes: 1, wordCount: 3, runs: [0, 1, 2].map(text => ({ text, decayStage: text })) },
    { id: 'm002', index: 1, kind: 'p', core: false, optional: false, themes: 1, wordCount: WORDS, runs: [{ text: 3 }] },
  ]
  return {
    format: 1, chapterId, contentVersion: 1, strings, exprs: [], blocks, mods: [], cues: [],
    scenes: [{ id: chapterId + '.s01', firstBlock: 0, blockCount: 2, pace: 'para', mood: 0, themes: 1, decay }],
  }
}

function snapshotFor(stages: Uint8Array): ReaderSnapshot {
  return {
    cards: 0, laws: new Uint8Array(), facts: new Map(), decayStages: stages, time: { night: false, season: 0 },
    glossaryStage: 0, locale: 'ru', runN: 1, seen: new Set(), marked: new Set(), copied: new Set(),
  }
}

const initial = () => createInitialSave('book', 1, 'ru')

function visitOnce(chapter: CompiledChapter, save: SaveFile): SaveFile {
  const visit = createChapterVisit(chapter, save)
  for (const block of chapter.blocks) visit.see(block.id)
  return visit.saveInto(save)
}

describe('chapter visits', () => {
  const everyVisit = chapterWith({ kind: 'visits', step: 1 })

  it('changes the text only between visits and one stage at a time', () => {
    let save = initial()
    const stages: number[] = []
    for (let i = 0; i < 4; i++) {
      const visit = createChapterVisit(everyVisit, save)
      stages.push(visit.stages[0] ?? -1)
      visit.see('m001')
      expect(visit.stages[0]).toBe(stages[i])
      save = visit.saveInto(save)
    }
    expect(stages).toEqual([0, 1, 2, 2])
  })

  it('counts one visit per opening and marks a return on the second one', () => {
    const save = visitOnce(everyVisit, initial())
    const visit = createChapterVisit(everyVisit, save)
    expect(visit.log.flags[0]).toBe(LOG_FLAG_SEEN)
    expect(visit.see('m001')).toBe(true)
    expect(visit.see('m001')).toBe(false)
    expect(visit.see('unknown')).toBe(false)
    expect(visit.log.visits[0]).toBe(2)
    expect(visit.log.flags[0]).toBe(LOG_FLAG_SEEN | LOG_FLAG_RETURN)
  })

  it('waits for the milestone chapter', () => {
    const chapter = chapterWith({ kind: 'chapter', chapter: 'ch02' })
    const save = visitOnce(chapter, visitOnce(chapter, initial()))
    expect(createChapterVisit(chapter, save).stages[0]).toBe(0)
    const later = visitOnce(chapterWith({ kind: 'none' }, 'ch02'), save)
    expect(createChapterVisit(chapter, later).stages[0]).toBe(1)
  })

  it('neither reads nor writes history when the log is off', () => {
    const save = visitOnce(everyVisit, initial())
    const off = { ...save, settings: { ...save.settings, log: false } }
    const visit = createChapterVisit(everyVisit, off)
    expect(visit.stages[0]).toBe(0)
    expect(visit.log.visits[0]).toBe(0)
    visit.see('m001')
    expect(visit.saveInto(off)).toBe(off)
  })

  it('shows the previous wording only with recall and lists only seen versions', () => {
    const save = visitOnce(everyVisit, visitOnce(everyVisit, initial()))
    const visit = createChapterVisit(everyVisit, save)
    const snapshot = snapshotFor(visit.stages)
    const texts = (recall: boolean) => resolveReading(everyVisit, snapshot, recall).runs
      .filter(run => run.text !== strings[3]).map(run => [run.text, run.ghost])
    expect(texts(false)).toEqual([['one', false]])
    expect(texts(true)).toEqual([['one', false], ['one two', true]])
    expect(seenVersions(everyVisit, snapshot, visit, 'm001')).toEqual(['one two three', 'one two'])
    expect(seenVersions(everyVisit, snapshot, visit, 'm002')).toEqual([])
  })
})

describe('reading telemetry', () => {
  function session() {
    const chapter = chapterWith({ kind: 'none' })
    const visit = createChapterVisit(chapter, initial())
    return { visit, telemetry: createReadingTelemetry(chapter, resolveReading(chapter, snapshotFor(visit.stages), false), visit) }
  }

  it('stops counting after the reader goes idle and caps one tick', () => {
    const { visit, telemetry } = session()
    expect(telemetry.tick('m002', LOG_TICK_MS * 10, 0)).toBe(true)
    expect(visit.log.dwellMs[1]).toBe(LOG_TICK_MS)
    expect(telemetry.tick('m002', LOG_TICK_MS, 60 * 60 * 1000)).toBe(false)
    expect(visit.log.dwellMs[1]).toBe(LOG_TICK_MS)
  })

  it('ignores invalid time and unknown paragraphs', () => {
    const { visit, telemetry } = session()
    for (const elapsed of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) expect(telemetry.tick('m002', elapsed, 0)).toBe(false)
    expect(telemetry.tick('m002', LOG_TICK_MS, -1)).toBe(false)
    expect(telemetry.tick('unknown', LOG_TICK_MS, 0)).toBe(false)
    expect(telemetry.tick(null, LOG_TICK_MS, 0)).toBe(false)
    expect(Array.from(visit.log.flags)).toEqual([0, 0])
  })

  it('learns the speed of this reader from finished paragraphs', () => {
    const { telemetry } = session()
    const before = telemetry.speed()
    const ticks = 10
    for (let i = 0; i < ticks; i++) telemetry.tick('m002', LOG_TICK_MS, 0)
    telemetry.pause()
    expect(telemetry.speed()).toBeCloseTo(WORDS * 60000 / (LOG_TICK_MS * ticks))
    expect(telemetry.speed()).not.toBe(before)
  })

  it('records a copy once and only from the threshold', () => {
    const { visit, telemetry } = session()
    expect(telemetry.noteCopy('m002', COPY_THRESHOLD_CHARS - 1)).toBe(false)
    expect(telemetry.noteCopy('m002', COPY_THRESHOLD_CHARS)).toBe(true)
    expect(telemetry.noteCopy('m002', COPY_THRESHOLD_CHARS)).toBe(false)
    expect(visit.log.flags[1]).toBe(LOG_FLAG_COPY)
  })

  it('stores the log in the save and reads it back', () => {
    const { visit, telemetry } = session()
    telemetry.tick('m002', LOG_TICK_MS, 0)
    const save = visit.saveInto(initial())
    const { log } = decodeChapterLog(save.chapters[0]!)
    expect(log?.dwellMs[1]).toBe(LOG_TICK_MS)
  })
})
