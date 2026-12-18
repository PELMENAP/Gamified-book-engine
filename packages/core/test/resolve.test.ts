import fc from 'fast-check'
import { IR_FORMAT, LAW_UNSET, LAYER_ORDER, OP_CARD, OP_LAW_EQ, OP_TIME_NIGHT, OP_TRUE, SEASON_WINTER } from '@gbe/format'
import type { Block, CompiledChapter, Layer, Mod, ReaderSnapshot, ResolvedChapter } from '@gbe/format'
import { describe, expect, it } from 'vitest'
import { createResolvedChapter, resolve } from '../src/index.ts'

function textOf(resolved: ResolvedChapter, blockIndex: number): string {
  const block = resolved.blocks[blockIndex]
  if (block === undefined) return ''
  let out = ''
  for (let i = 0; i < block.runCount; i++) {
    out += resolved.runs[block.runStart + i]?.text ?? ''
  }
  return out
}

function makeSnapshot(overrides: Partial<ReaderSnapshot> = {}): ReaderSnapshot {
  return {
    cards: 0,
    laws: new Uint8Array([LAW_UNSET]),
    time: { night: false, season: SEASON_WINTER },
    runN: 1,
    locale: 'ru',
    decayStages: new Uint8Array(8),
    seen: new Set(),
    marked: new Set(),
    facts: new Map(),
    copied: new Set(),
    glossaryStage: 0,
    ...overrides,
  }
}

describe('resolve unit tests', () => {
  it('applies layers in LAYER_ORDER and ascending priority', () => {
    const chapter: CompiledChapter = {
      format: IR_FORMAT,
      chapterId: 'ch01',
      contentVersion: 1,
      strings: ['база', 'закон', 'карта-низкий', 'карта-высокий'],
      exprs: [Int16Array.from([OP_TRUE])],
      scenes: [],
      blocks: [{ id: 'a001', index: 0, kind: 'p', core: false, optional: false, themes: 0, wordCount: 1, runs: [{ text: 0 }] }],
      mods: [
        {
          layer: 'card',
          priority: 10,
          when: 0,
          op: 'replace',
          target: 'a001',
          blocks: [{ id: 'r3', index: 3, kind: 'p', core: false, optional: false, themes: 0, wordCount: 1, runs: [{ text: 3 }] }],
        },
        {
          layer: 'card',
          priority: 1,
          when: 0,
          op: 'replace',
          target: 'a001',
          blocks: [{ id: 'r2', index: 2, kind: 'p', core: false, optional: false, themes: 0, wordCount: 1, runs: [{ text: 2 }] }],
        },
        {
          layer: 'law',
          priority: 0,
          when: 0,
          op: 'replace',
          target: 'a001',
          blocks: [{ id: 'a001', index: 1, kind: 'p', core: false, optional: false, themes: 0, wordCount: 1, runs: [{ text: 1 }] }],
        },
      ],
      cues: [],
    }
    const out = createResolvedChapter()
    resolve(chapter, makeSnapshot(), out)
    expect(out.blockCount).toBe(1)
    expect(textOf(out, 0)).toBe('карта-высокий')
  })

  it('normalizes whitespace with only the three spec rules and never moves punctuation', () => {
    const chapter: CompiledChapter = {
      format: IR_FORMAT,
      chapterId: 'ch01',
      contentVersion: 1,
      strings: ['  Привет  ', '  ,   мир  !  ', '   \t  '],
      exprs: [Int16Array.from([OP_TRUE])],
      scenes: [],
      blocks: [
        {
          id: 'a001',
          index: 0,
          kind: 'p',
          core: false,
          optional: false,
          themes: 0,
          wordCount: 2,
          runs: [{ text: 0 }, { text: 1 }],
        },
        {
          id: 'a002',
          index: 1,
          kind: 'p',
          core: false,
          optional: false,
          themes: 0,
          wordCount: 0,
          runs: [{ text: 2 }],
        },
      ],
      mods: [],
      cues: [],
    }
    const out = createResolvedChapter()
    resolve(chapter, makeSnapshot(), out)
    expect(out.blockCount).toBe(1)
    expect(textOf(out, 0)).toBe('Привет , мир !')
  })

  it('enforces core invariants as defense in depth even on adversarial IR', () => {
    const chapter: CompiledChapter = {
      format: IR_FORMAT,
      chapterId: 'ch01',
      contentVersion: 1,
      strings: ['Ядро', 'Плохая замена', 'Время'],
      exprs: [Int16Array.from([OP_TRUE])],
      scenes: [],
      blocks: [{ id: 'c001', index: 0, kind: 'p', core: true, optional: false, themes: 0, wordCount: 1, runs: [{ text: 0 }] }],
      mods: [
        { layer: 'card', priority: 0, when: 0, op: 'remove', target: 'c001' },
        {
          layer: 'card',
          priority: 1,
          when: 0,
          op: 'replace',
          target: 'c001',
          blocks: [{ id: 'x', index: 1, kind: 'p', core: false, optional: false, themes: 0, wordCount: 1, runs: [{ text: 1 }] }],
        },
        {
          layer: 'time',
          priority: 0,
          when: 0,
          op: 'replace',
          target: 'c001',
          blocks: [{ id: 'c001', index: 2, kind: 'p', core: true, optional: false, themes: 0, wordCount: 1, runs: [{ text: 2 }] }],
        },
      ],
      cues: [],
    }
    const out = createResolvedChapter()
    resolve(chapter, makeSnapshot(), out)
    expect(out.blockCount).toBe(1)
    expect(out.blocks[0]?.core).toBe(true)
    expect(textOf(out, 0)).toBe('Ядро')
  })

  it('clamps decay stage to max available stage and reuses output arrays', () => {
    const chapter: CompiledChapter = {
      format: IR_FORMAT,
      chapterId: 'ch01',
      contentVersion: 1,
      strings: ['среда', 'четверг', 'пропал'],
      exprs: [Int16Array.from([OP_TRUE])],
      scenes: [],
      blocks: [
        {
          id: 'd001',
          index: 0,
          kind: 'p',
          core: false,
          optional: false,
          themes: 0,
          wordCount: 1,
          runs: [
            { text: 0, decayStage: 0 },
            { text: 1, decayStage: 1 },
            { text: 2, decayStage: 2 },
          ],
        },
      ],
      mods: [],
      cues: [],
    }
    const out = createResolvedChapter()
    const blocksRef = out.blocks
    const runsRef = out.runs

    resolve(chapter, makeSnapshot({ decayStages: new Uint8Array([0]) }), out)
    expect(textOf(out, 0)).toBe('среда')
    resolve(chapter, makeSnapshot({ decayStages: new Uint8Array([1]) }), out)
    expect(textOf(out, 0)).toBe('четверг')
    resolve(chapter, makeSnapshot({ decayStages: new Uint8Array([99]) }), out)
    expect(textOf(out, 0)).toBe('пропал')
    expect(out.blocks).toBe(blocksRef)
    expect(out.runs).toBe(runsRef)
  })

  it('applies step 8 glossary display stages and clamps glossaryStage', () => {
    const chapter: CompiledChapter = {
      format: IR_FORMAT,
      chapterId: 'ch01',
      contentVersion: 1,
      strings: ['От ', 'хиуса', ', тихо.'],
      exprs: [Int16Array.from([OP_TRUE])],
      scenes: [],
      blocks: [
        {
          id: 'g001',
          index: 0,
          kind: 'p',
          core: false,
          optional: false,
          themes: 0,
          wordCount: 3,
          runs: [{ text: 0 }, { text: 1, word: 0, wordForm: 0 }, { text: 2 }],
        },
      ],
      mods: [],
      cues: [],
    }
    const glossary = {
      entries: [
        {
          forms: [
            {
              word: 'хиуса',
              gloss: 'морозного ветра',
              stages: ['морозного ветра (хиуса)', 'хиуса (морозного ветра)', 'хиуса'],
            },
          ],
        },
      ],
    }
    const out = createResolvedChapter()

    resolve(chapter, makeSnapshot({ glossaryStage: 0 }), out)
    expect(textOf(out, 0)).toBe('От хиуса, тихо.')
    expect(out.runs[1]?.word).toBe(0)

    resolve(chapter, makeSnapshot({ glossaryStage: -1 }), out, glossary)
    expect(textOf(out, 0)).toBe('От морозного ветра (хиуса), тихо.')
    expect(out.runs[1]?.word).toBe(0)

    resolve(chapter, makeSnapshot({ glossaryStage: 1 }), out, glossary)
    expect(textOf(out, 0)).toBe('От хиуса (морозного ветра), тихо.')

    resolve(chapter, makeSnapshot({ glossaryStage: 9 }), out, glossary)
    expect(textOf(out, 0)).toBe('От хиуса, тихо.')
  })
})

describe('resolve property tests', () => {
  const strings = ['  альфа  ', '  бета  ', 'гамма , ', 'дельта', '   ']
  const exprs = [
    Int16Array.from([OP_TRUE]),
    Int16Array.from([OP_CARD, 0]),
    Int16Array.from([OP_LAW_EQ, 0, 1]),
    Int16Array.from([OP_TIME_NIGHT]),
  ]

  const modArb = (targets: readonly string[], isTimeAllowed: boolean): fc.Arbitrary<Mod> =>
    fc
      .record({
        layer: fc.constantFrom<Layer>(...LAYER_ORDER),
        priority: fc.integer({ min: -5, max: 5 }),
        when: fc.integer({ min: 0, max: exprs.length - 1 }),
        op: fc.constantFrom<'before' | 'after' | 'replace' | 'remove'>('before', 'after', 'replace', 'remove'),
        target: fc.constantFrom(...targets),
        textIdx: fc.integer({ min: 0, max: strings.length - 2 }),
        coreReplacement: fc.boolean(),
      })
      .map((raw): Mod => {
        const layer = isTimeAllowed ? raw.layer : raw.layer === 'time' ? 'card' : raw.layer
        const block: Block = {
          id: `m_${raw.target}_${raw.priority}`,
          index: 4,
          kind: 'p',
          core: raw.coreReplacement,
          optional: false,
          themes: 0,
          wordCount: 1,
          runs: [{ text: raw.textIdx }],
        }
        if (raw.op === 'remove') return { layer, priority: raw.priority, when: raw.when, op: 'remove', target: raw.target }
        return { layer, priority: raw.priority, when: raw.when, op: raw.op, target: raw.target, blocks: [block] }
      })

  const snapArb: fc.Arbitrary<ReaderSnapshot> = fc
    .record({
      cards: fc.integer({ min: 0, max: 15 }),
      law0: fc.integer({ min: LAW_UNSET, max: 2 }),
      night: fc.boolean(),
      d0: fc.integer({ min: 0, max: 5 }),
      d1: fc.integer({ min: 0, max: 5 }),
    })
    .map((r) => makeSnapshot({ cards: r.cards, laws: new Uint8Array([r.law0]), time: { night: r.night, season: 0 }, decayStages: new Uint8Array([r.d0, r.d1, 0, 0, 0]) }))

  it('preserves determinism, core survival, time isolation and whitespace invariants', () => {
    const baseBlocks: Block[] = [
      { id: 'c001', index: 0, kind: 'p', core: true, optional: false, themes: 0, wordCount: 1, runs: [{ text: 0 }, { text: 1 }] },
      { id: 'o001', index: 1, kind: 'p', core: false, optional: true, themes: 0, wordCount: 1, runs: [{ text: 2 }, { text: 3 }] },
      { id: 'e001', index: 2, kind: 'p', core: false, optional: false, themes: 0, wordCount: 0, runs: [{ text: 4 }] },
    ]
    const targetIds = baseBlocks.map((b) => b.id)

    fc.assert(
      fc.property(fc.array(modArb(targetIds, true), { maxLength: 10 }), snapArb, (mods, snap) => {
        const chapter: CompiledChapter = {
          format: IR_FORMAT,
          chapterId: 'ch01',
          contentVersion: 1,
          strings,
          exprs,
          scenes: [],
          blocks: baseBlocks,
          mods,
          cues: [],
        }
        const out1 = createResolvedChapter()
        const out2 = createResolvedChapter()
        resolve(chapter, snap, out1)
        resolve(chapter, snap, out2)
        expect(out2).toEqual(out1)

        let coreCount = 0
        for (let i = 0; i < out1.blockCount; i++) {
          const block = out1.blocks[i]!
          if (block.core) coreCount++
          const text = textOf(out1, i)
          expect(text.trim().length).toBeGreaterThan(0)
          expect(text).not.toContain('  ')
          expect(text.startsWith(' ')).toBe(false)
          expect(text.endsWith(' ')).toBe(false)
        }
        expect(coreCount).toBeGreaterThanOrEqual(1)

        const noTimeChapter: CompiledChapter = {
          ...chapter,
          mods: mods.filter((m) => !(m.layer === 'time' && m.target === 'c001')),
        }
        const outNoTime = createResolvedChapter()
        resolve(noTimeChapter, snap, outNoTime)
        const coreTexts = (res: ResolvedChapter) =>
          res.blocks.map((b, i) => (b.core ? textOf(res, i) : null)).filter((t) => t !== null)
        expect(coreTexts(out1)).toEqual(coreTexts(outNoTime))
      }),
      { numRuns: 200 },
    )
  })
})
