import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createResolvedChapter, resolve } from '@gbe/core'
import { SEASON_WINTER } from '@gbe/format'
import type { GlossaryEntry, ReaderSnapshot } from '@gbe/format'
import { describe, expect, it } from 'vitest'
import {
  compileChapter,
  createExprSymbols,
  createGlossaryTable,
  formatCompileError,
  formatGlossaryDisplay,
  resolveGlossaryRef,
  runChapterPipeline,
  selectGlossaryStageIndex,
  toResolvedGlossaryTable,
} from '../src/index.ts'

const HIUS_ENTRY: GlossaryEntry = {
  word: 'хиус',
  meaning: 'морозный ветер',
  origin: 'сибирский говор',
  forms: {
    nom: { word: 'хиус', gloss: 'морозный ветер' },
    gen: { word: 'хиуса', gloss: 'морозного ветра' },
  },
  stages: [
    { from: 'ch01', show: '{gloss} ({word})' },
    { from: 'ch04', show: '{word} ({gloss})' },
    { from: 'ch07', show: '{word}' },
  ],
}

function makeSnapshot(glossaryStage: number): ReaderSnapshot {
  return {
    cards: 0,
    laws: new Uint8Array(0),
    time: { night: false, season: SEASON_WINTER },
    runN: 1,
    locale: 'ru',
    decayStages: new Uint8Array(8),
    seen: new Set(),
    marked: new Set(),
    facts: new Map(),
    copied: new Set(),
    glossaryStage,
  }
}

function textOfBlock(resolved: ReturnType<typeof createResolvedChapter>, index: number): string {
  const block = resolved.blocks[index]
  if (block === undefined) return ''
  let text = ''
  for (let i = 0; i < block.runCount; i++) text += resolved.runs[block.runStart + i]?.text ?? ''
  return text
}

function makeTempBook(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'gbe-glossary-'))
  for (const [rel, content] of Object.entries(files)) {
    const full = join(root, rel)
    mkdirSync(join(full, '..'), { recursive: true })
    writeFileSync(full, content, 'utf8')
  }
  return root
}

describe('glossary table and formatter', () => {
  it('resolves {w хиус.gen} and bare {w хиус} with deterministic indices', () => {
    const built = createGlossaryTable([HIUS_ENTRY])
    expect(built.errors).toEqual([])
    const table = built.table!

    const gen = resolveGlossaryRef(table, 'хиус', 'gen')
    expect(gen).toEqual({
      ok: true,
      ref: { wordIndex: 0, formIndex: 0, text: 'хиуса', gloss: 'морозного ветра' },
    })

    const bare = resolveGlossaryRef(table, 'хиус', null)
    expect(bare).toEqual({
      ok: true,
      ref: { wordIndex: 0, formIndex: 1, text: 'хиус', gloss: 'морозный ветер' },
    })

    expect(formatGlossaryDisplay('{gloss} ({word})', 'хиуса', 'морозного ветра')).toBe('морозного ветра (хиуса)')
    expect(formatGlossaryDisplay('{word} ({gloss})', 'хиуса', 'морозного ветра')).toBe('хиуса (морозного ветра)')
    expect(formatGlossaryDisplay('{word}', 'хиуса', 'морозного ветра')).toBe('хиуса')
  })

  it('selects active glossary stage across chapter ids', () => {
    expect(selectGlossaryStageIndex(HIUS_ENTRY, 'ch01')).toBe(0)
    expect(selectGlossaryStageIndex(HIUS_ENTRY, 'ch03')).toBe(0)
    expect(selectGlossaryStageIndex(HIUS_ENTRY, 'ch04')).toBe(1)
    expect(selectGlossaryStageIndex(HIUS_ENTRY, 'ch07')).toBe(2)
    expect(selectGlossaryStageIndex(HIUS_ENTRY, 'ch10')).toBe(2)
    expect(selectGlossaryStageIndex({ stages: [] }, 'ch05')).toBe(0)
    expect(selectGlossaryStageIndex({ stages: [{ from: 'ch03', show: '{word}' }] }, 'ch01')).toBe(0)
  })

  it('rejects duplicate glossary words', () => {
    const built = createGlossaryTable([HIUS_ENTRY, HIUS_ENTRY])
    expect(built.table).toBeNull()
    expect(built.errors).toEqual(['duplicate glossary word "хиус"'])
  })
})

describe('glossary compilation and step 8 resolution', () => {
  it('compiles {w хиус.gen} into Run.word/Run.wordForm/text and renders all 3 stages', () => {
    const table = createGlossaryTable([HIUS_ENTRY]).table!
    const compiled = compileChapter({
      chapterId: 'ch01',
      contentVersion: 1,
      scenes: [{ file: 's01.bmd', source: '::scene{id=ch01.s01}\n\nС окраины тянет {w хиус.gen}. ^a001\n' }],
      symbols: createExprSymbols([], []),
      glossary: table,
    })
    expect(compiled.errors.map(formatCompileError)).toEqual([])
    const chapter = compiled.chapter!
    const wordRun = chapter.blocks[0]?.runs[1]
    expect(wordRun?.word).toBe(0)
    expect(wordRun?.wordForm).toBe(0)
    expect(chapter.strings[wordRun?.text ?? -1]).toBe('хиуса')
    expect(chapter.blocks[0]?.wordCount).toBeGreaterThanOrEqual(4)

    const runtimeGlossary = toResolvedGlossaryTable(table)
    const out = createResolvedChapter()

    resolve(chapter, makeSnapshot(0), out, runtimeGlossary)
    expect(textOfBlock(out, 0)).toBe('С окраины тянет морозного ветра (хиуса).')
    expect(out.runs[1]?.word).toBe(0)

    resolve(chapter, makeSnapshot(1), out, runtimeGlossary)
    expect(textOfBlock(out, 0)).toBe('С окраины тянет хиуса (морозного ветра).')
    expect(out.runs[1]?.word).toBe(0)

    resolve(chapter, makeSnapshot(2), out, runtimeGlossary)
    expect(textOfBlock(out, 0)).toBe('С окраины тянет хиуса.')
    expect(out.runs[1]?.word).toBe(0)
  })

  it('reports exact file:line:col on unknown word, missing form, missing nom and missing glossary table', () => {
    const table = createGlossaryTable([HIUS_ENTRY]).table!
    const noNomTable = createGlossaryTable([
      {
        ...HIUS_ENTRY,
        forms: { gen: { word: 'хиуса', gloss: 'морозного ветра' } },
      },
    ]).table!

    const unknownWord = compileChapter({
      chapterId: 'ch01',
      contentVersion: 1,
      scenes: [{ file: 's01.bmd', source: '::scene{id=ch01.s01}\n\nТянет {w пурга.gen}. ^a001\n' }],
      symbols: createExprSymbols([], []),
      glossary: table,
    })
    expect(unknownWord.errors[0]).toMatchObject({
      code: 'glossary-error',
      pos: { file: 's01.bmd', line: 3, col: 10 },
    })

    const missingForm = compileChapter({
      chapterId: 'ch01',
      contentVersion: 1,
      scenes: [{ file: 's01.bmd', source: '::scene{id=ch01.s01}\n\nТянет {w хиус.dat}. ^a001\n' }],
      symbols: createExprSymbols([], []),
      glossary: table,
    })
    expect(missingForm.errors[0]).toMatchObject({
      code: 'glossary-error',
      pos: { file: 's01.bmd', line: 3, col: 15 },
    })

    const missingNom = compileChapter({
      chapterId: 'ch01',
      contentVersion: 1,
      scenes: [{ file: 's01.bmd', source: '::scene{id=ch01.s01}\n\nДует {w хиус}. ^a001\n' }],
      symbols: createExprSymbols([], []),
      glossary: noNomTable,
    })
    expect(missingNom.errors[0]).toMatchObject({
      code: 'glossary-error',
      pos: { file: 's01.bmd', line: 3, col: 9 },
    })

    const missingTable = compileChapter({
      chapterId: 'ch01',
      contentVersion: 1,
      scenes: [{ file: 's01.bmd', source: '::scene{id=ch01.s01}\n\nДует {w хиус}. ^a001\n' }],
      symbols: createExprSymbols([], []),
    })
    expect(missingTable.errors[0]).toMatchObject({
      code: 'glossary-error',
      pos: { file: 's01.bmd', line: 3, col: 6 },
    })
  })

  it('runs through runChapterPipeline with chapter-specific stages and preserved punctuation', () => {
    const root = makeTempBook({
      'book.yaml': [
        'format: 1',
        'id: gloss-book',
        'title: { ru: Тест }',
        'author: ""',
        'defaultLocale: ru',
        'locales: [ru]',
        'contentVersion: 1',
        'parts: ["01"]',
        '',
      ].join('\n'),
      'deck.yaml': 'format: 1\navailableByPart:\n  "01": 0\ncards: []\n',
      'glossary/hius.yaml': [
        'word: хиус',
        'meaning: морозный ветер',
        'origin: сибирский говор',
        'forms:',
        '  nom: { word: хиус, gloss: морозный ветер }',
        '  gen: { word: хиуса, gloss: морозного ветра }',
        'stages:',
        '  - { from: ch01, show: "{gloss} ({word})" }',
        '  - { from: ch04, show: "{word} ({gloss})" }',
        '  - { from: ch07, show: "{word}" }',
        '',
      ].join('\n'),
      'parts/01/ch01/s01.bmd': '::scene{id=ch01.s01}\n\nВ комнате пахнет от {w хиус.gen}, и {w хиус} крепчает. ^a001\n',
      'parts/01/ch04/s01.bmd': '::scene{id=ch04.s01}\n\nВ комнате пахнет от {w хиус.gen}, и {w хиус} крепчает. ^a002\n',
      'parts/01/ch07/s01.bmd': '::scene{id=ch07.s01}\n\nВ комнате пахнет от {w хиус.gen}, и {w хиус} крепчает. ^a003\n',
    })
    try {
      const ch01 = runChapterPipeline({ bookDir: root, chapterId: 'ch01', target: 'text' })
      expect(ch01.errors).toEqual([])
      expect(ch01.output).toBe('В комнате пахнет от морозного ветра (хиуса), и морозный ветер (хиус) крепчает.\n')

      const ch04 = runChapterPipeline({ bookDir: root, chapterId: 'ch04', target: 'text' })
      expect(ch04.errors).toEqual([])
      expect(ch04.output).toBe('В комнате пахнет от хиуса (морозного ветра), и хиус (морозный ветер) крепчает.\n')

      const ch07 = runChapterPipeline({ bookDir: root, chapterId: 'ch07', target: 'text' })
      expect(ch07.errors).toEqual([])
      expect(ch07.output).toBe('В комнате пахнет от хиуса, и хиус крепчает.\n')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
