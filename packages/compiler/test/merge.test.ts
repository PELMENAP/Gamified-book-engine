import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import fc from 'fast-check'
import { createResolvedChapter, resolve } from '@gbe/core'
import { LAW_UNSET, SEASON_NAMES } from '@gbe/format'
import type { ReaderSnapshot } from '@gbe/format'
import { describe, expect, it } from 'vitest'
import {
  compileChapter,
  createExprSymbols,
  createGlossaryTable,
  decodeCompiledChapter,
  encodeCompiledChapter,
  formatCompileError,
  parseLayerBmd,
} from '../src/index.ts'
import { stableJson } from './golden-json.ts'

const GOLDEN_DIR = join(import.meta.dirname, 'golden-merge')
const UPDATE = process.env['GOLDEN_UPDATE'] === '1'

const CARD_IDS = ['thoughts', 'expanded', 'distill', 'facts'] as const
const LAWS = [{ id: 'mind', values: ['error', 'goal'] }] as const
const SPEAKERS = new Map<string, number>([
  ['lux', 0],
  ['ipsam', 1],
])
const THEMES = new Map<string, number>([
  ['city', 0],
  ['body', 1],
])

function makeSymbols() {
  return createExprSymbols(CARD_IDS, LAWS)
}

function makeGlossary() {
  const built = createGlossaryTable([
    {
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
    },
  ])
  if (built.table === null) throw new Error(built.errors.join('\n'))
  return built.table
}

function readGolden(name: string): string {
  return readFileSync(join(GOLDEN_DIR, name), 'utf8').replace(/\r\n/g, '\n')
}

function snapshotFrom(cards: number, law0: number, night: boolean, decayStage: number): ReaderSnapshot {
  return {
    cards,
    laws: new Uint8Array([law0]),
    time: { night, season: 0 },
    runN: 1,
    locale: 'ru',
    decayStages: new Uint8Array(16).fill(decayStage),
    seen: new Set(),
    marked: new Set(),
    facts: new Map(),
    copied: new Set(),
    glossaryStage: 0,
  }
}

describe('golden merge and IR codec', () => {
  it('compiles scenes and layer files to the committed IR golden and round-trips identically', () => {
    const result = compileChapter({
      chapterId: 'ch01',
      contentVersion: 1,
      scenes: [{ file: 's01.bmd', source: readGolden('s01.bmd') }],
      layers: [
        { file: 's01.thoughts.bmd', source: readGolden('s01.thoughts.bmd') },
        { file: 's01.law-mind-error.bmd', source: readGolden('s01.law-mind-error.bmd') },
        { file: 's01.time-night.bmd', source: readGolden('s01.time-night.bmd') },
      ],
      symbols: makeSymbols(),
      speakers: SPEAKERS,
      themes: THEMES,
      glossary: makeGlossary(),
    })

    expect(result.errors.map(formatCompileError)).toEqual([])
    expect(result.chapter).not.toBeNull()
    const chapter = result.chapter!

    const encoded = encodeCompiledChapter(chapter)
    const decoded = decodeCompiledChapter(encoded)
    expect(decoded).toEqual(chapter)

    const actual = stableJson(JSON.parse(encoded))
    const goldenPath = join(GOLDEN_DIR, 'chapter.ir.json')
    if (UPDATE) writeFileSync(goldenPath, actual, 'utf8')
    expect(existsSync(goldenPath), `missing ${goldenPath}; run with GOLDEN_UPDATE=1`).toBe(true)
    expect(actual).toBe(readGolden('chapter.ir.json'))
  })

  it('round-trips encode/decode preserving resolved output across random snapshots', () => {
    const result = compileChapter({
      chapterId: 'ch01',
      contentVersion: 1,
      scenes: [{ file: 's01.bmd', source: readGolden('s01.bmd') }],
      layers: [
        { file: 's01.thoughts.bmd', source: readGolden('s01.thoughts.bmd') },
        { file: 's01.law-mind-error.bmd', source: readGolden('s01.law-mind-error.bmd') },
        { file: 's01.time-night.bmd', source: readGolden('s01.time-night.bmd') },
      ],
      symbols: makeSymbols(),
      speakers: SPEAKERS,
      themes: THEMES,
      glossary: makeGlossary(),
    })
    const chapter = result.chapter!
    const decoded = decodeCompiledChapter(encodeCompiledChapter(chapter))
    const outA = createResolvedChapter()
    const outB = createResolvedChapter()

    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: (1 << CARD_IDS.length) - 1 }),
        fc.integer({ min: LAW_UNSET, max: 2 }),
        fc.boolean(),
        fc.integer({ min: 0, max: 5 }),
        fc.integer({ min: 0, max: SEASON_NAMES.length - 1 }),
        (cards, law0, night, decayStage, season) => {
          const snap = snapshotFrom(cards, law0, night, decayStage)
          snap.time.season = season
          resolve(chapter, snap, outA)
          resolve(decoded, snap, outB)
          expect(outB).toEqual(outA)
        },
      ),
      { numRuns: 100 },
    )
  })

  it('rejects malformed encoded IR on decode', () => {
    expect(() => decodeCompiledChapter('{}')).toThrow(/format/)
    expect(() =>
      decodeCompiledChapter(
        JSON.stringify({
          format: 99,
          chapterId: 'ch01',
          contentVersion: 1,
          strings: [],
          exprs: [[1]],
          scenes: [],
          blocks: [],
          mods: [],
          cues: [],
        }),
      ),
    ).toThrow(/unsupported IR format/)
    expect(() =>
      decodeCompiledChapter(
        JSON.stringify({
          format: 1,
          chapterId: 'ch01',
          contentVersion: 1,
          strings: ['ok'],
          exprs: [[1]],
          scenes: [],
          blocks: [{ id: 'a001', index: 0, kind: 'p', core: false, optional: false, themes: 0, wordCount: 1, runs: [{ text: 5 }] }],
          mods: [],
          cues: [],
        }),
      ),
    ).toThrow(/text/)
  })
})

describe('layer parser and merge errors', () => {
  const BASE_SCENE = [
    '::scene{id=ch01.s01 mood=calm pace=para}',
    '',
    'Обычный блок. ^a001',
    '',
    '::core',
    'Обязательный блок. ^a002',
    '::end',
    '',
  ].join('\n')

  it('reports exact file:line:col for missing target, core removal, non-core replace, time on core and conflicts', () => {
    const missingTarget = compileChapter({
      chapterId: 'ch01',
      contentVersion: 1,
      scenes: [{ file: 's01.bmd', source: BASE_SCENE }],
      layers: [{ file: 's01.thoughts.bmd', source: '::layer{when=card.thoughts}\n\n::remove ^zzzz\n' }],
      symbols: makeSymbols(),
    })
    expect(missingTarget.chapter).toBeNull()
    expect(missingTarget.errors[0]).toMatchObject({
      code: 'missing-target',
      pos: { file: 's01.thoughts.bmd', line: 3, col: 10 },
    })

    const removeCore = compileChapter({
      chapterId: 'ch01',
      contentVersion: 1,
      scenes: [{ file: 's01.bmd', source: BASE_SCENE }],
      layers: [{ file: 's01.thoughts.bmd', source: '::layer{when=card.thoughts}\n\n::remove ^a002\n' }],
      symbols: makeSymbols(),
    })
    expect(removeCore.errors[0]).toMatchObject({
      code: 'core-remove',
      pos: { file: 's01.thoughts.bmd', line: 3, col: 1 },
    })

    const replaceCoreNonCore = compileChapter({
      chapterId: 'ch01',
      contentVersion: 1,
      scenes: [{ file: 's01.bmd', source: BASE_SCENE }],
      layers: [{ file: 's01.thoughts.bmd', source: '::layer{when=card.thoughts}\n\n::replace ^a002\nНе core. ^b001\n' }],
      symbols: makeSymbols(),
    })
    expect(replaceCoreNonCore.errors[0]).toMatchObject({
      code: 'core-replace',
      pos: { file: 's01.thoughts.bmd', line: 3, col: 1 },
    })

    const timeOnCore = compileChapter({
      chapterId: 'ch01',
      contentVersion: 1,
      scenes: [{ file: 's01.bmd', source: BASE_SCENE }],
      layers: [{ file: 's01.time-night.bmd', source: '::layer{when=time.night}\n\n::after ^a002\nВечер. ^b002\n' }],
      symbols: makeSymbols(),
    })
    expect(timeOnCore.errors[0]).toMatchObject({
      code: 'time-modifies-core',
      pos: { file: 's01.time-night.bmd', line: 3, col: 1 },
    })

    const conflict = compileChapter({
      chapterId: 'ch01',
      contentVersion: 1,
      scenes: [{ file: 's01.bmd', source: BASE_SCENE }],
      layers: [
        { file: 's01.thoughts.bmd', source: '::layer{when=card.thoughts priority=2}\n\n::remove ^a001\n' },
        { file: 's01.expanded.bmd', source: '::layer{when=card.expanded priority=2}\n\n::replace ^a001\nЗамена. ^b003\n' },
      ],
      symbols: makeSymbols(),
    })
    expect(conflict.errors[0]).toMatchObject({
      code: 'mod-conflict',
      pos: { file: 's01.expanded.bmd', line: 3, col: 1 },
    })
  })

  it('allows replacing a core block with a ::core block', () => {
    const ok = compileChapter({
      chapterId: 'ch01',
      contentVersion: 1,
      scenes: [{ file: 's01.bmd', source: BASE_SCENE }],
      layers: [
        {
          file: 's01.thoughts.bmd',
          source: '::layer{when=card.thoughts}\n\n::replace ^a002\n::core\nДругой обязательный. ^b001\n::end\n',
        },
      ],
      symbols: makeSymbols(),
    })
    expect(ok.errors.map(formatCompileError)).toEqual([])
    expect(ok.chapter?.mods[0]?.blocks?.[0]?.core).toBe(true)
  })

  it('reports layer syntax errors and malformed layer expressions with positions', () => {
    expect(parseLayerBmd('::remove ^a001\n', 'bad.thoughts.bmd').errors.map((e) => e.code)).toEqual([
      'op-before-layer',
      'missing-layer',
    ])
    expect(
      parseLayerBmd('::layer{when=card.thoughts layer=bogus priority=abc}\n', 'bad.thoughts.bmd').errors.map((e) => e.code),
    ).toEqual(['unknown-layer', 'invalid-priority'])

    const badExpr = compileChapter({
      chapterId: 'ch01',
      contentVersion: 1,
      scenes: [{ file: 's01.bmd', source: BASE_SCENE }],
      layers: [{ file: 's01.law-mind-error.bmd', source: '::layer{when=law.mind == maybe}\n\n::remove ^a001\n' }],
      symbols: makeSymbols(),
    })
    expect(badExpr.errors[0]).toMatchObject({
      code: 'expr-error',
      pos: { file: 's01.law-mind-error.bmd', line: 1, col: 26 },
    })
  })
})
