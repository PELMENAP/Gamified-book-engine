import fc from 'fast-check'
import { evaluate } from '@gbe/core'
import {
  EXPR_MAX_LENGTH,
  EXPR_MAX_STACK,
  LAW_UNSET,
  OP_AND,
  OP_CARD,
  OP_COPIED,
  OP_FACT,
  OP_FACT_EQ,
  OP_FALSE,
  OP_LAW_EQ,
  OP_LOCALE_EQ,
  OP_MARKED,
  OP_NOT,
  OP_OR,
  OP_RUN_EQ,
  OP_SEASON_EQ,
  OP_SEEN,
  OP_TIME_NIGHT,
  OP_TRUE,
  SEASON_NAMES,
  SEASON_WINTER,
} from '@gbe/format'
import type { ReaderSnapshot } from '@gbe/format'
import { describe, expect, it } from 'vitest'
import {
  compileExpr,
  createExprSymbols,
  evaluateExprAst,
  formatExprError,
  parseExpr,
  printExprAst,
} from '../src/index.ts'
import type { ExprAst } from '../src/index.ts'

const CARD_IDS = ['thoughts', 'expanded', 'distill', 'facts', 'pulse'] as const
const LAWS = [
  { id: 'mind', values: ['error', 'goal'] },
  { id: 'order', values: ['drift', 'hold'] },
] as const
const BLOCK_IDS = ['a7f3', 'b19c', 'c01d'] as const
const CHAPTER_IDS = ['ch01', 'ch03', 'ch07'] as const
const FACT_IDS = ['silent', 'door'] as const
const FACT_VALUES = ['open', 'shut'] as const
const LOCALES = ['ru', 'en'] as const

function makeSymbols() {
  return createExprSymbols(CARD_IDS, LAWS)
}

describe('expression parser and compiler — unit tests', () => {
  it('parses operator precedence not > and > or and parentheses', () => {
    const symbols = makeSymbols()
    const parsed = parseExpr('not card.thoughts and time.night or card.facts')
    expect(parsed.errors).toEqual([])
    expect(parsed.ast).not.toBeNull()
    expect(printExprAst(parsed.ast!)).toBe('(((not card.thoughts) and time.night) or card.facts)')

    const compiled = compileExpr('not card.thoughts and time.night or card.facts', symbols)
    expect(compiled.errors.map(formatExprError)).toEqual([])
    expect(Array.from(compiled.program!)).toEqual([OP_CARD, 0, OP_NOT, OP_TIME_NIGHT, OP_AND, OP_CARD, 3, OP_OR])
  })

  it('compiles every field form to exact OP_* bytecode with 1-based law values', () => {
    const symbols = makeSymbols()
    const cases: { src: string; expected: number[] }[] = [
      { src: 'true', expected: [OP_TRUE] },
      { src: 'false', expected: [OP_FALSE] },
      { src: 'card.expanded', expected: [OP_CARD, 1] },
      { src: 'law.mind == error', expected: [OP_LAW_EQ, 0, 1] },
      { src: 'law.mind == goal', expected: [OP_LAW_EQ, 0, 2] },
      { src: 'time.night', expected: [OP_TIME_NIGHT] },
      { src: 'time.season == winter', expected: [OP_SEASON_EQ, SEASON_WINTER] },
      { src: 'run.n == 2', expected: [OP_RUN_EQ, 2] },
      { src: 'seen.a7f3', expected: [OP_SEEN, 0] },
      { src: 'marked.a7f3', expected: [OP_MARKED, 0] },
      { src: 'fact.silent', expected: [OP_FACT, 1] },
      { src: 'fact.door == open', expected: [OP_FACT_EQ, 2, 3] },
      { src: 'copied.ch03', expected: [OP_COPIED, 4] },
      { src: 'locale == en', expected: [OP_LOCALE_EQ, 5] },
    ]
    for (const item of cases) {
      const compiled = compileExpr(item.src, symbols)
      expect(compiled.errors.map(formatExprError)).toEqual([])
      expect(Array.from(compiled.program!), item.src).toEqual(item.expected)
    }
    expect(symbols.strings).toEqual(['a7f3', 'silent', 'door', 'open', 'ch03', 'en'])
  })

  it('reports Russian/UTF-8 and multi-line errors relative to base .bmd Position', () => {
    const base = { file: 'ch01/s01.bmd', line: 12, col: 5 }
    const result = parseExpr('card.thoughts and\n  неизвестно', base)
    expect(result.ast).toBeNull()
    expect(result.errors).toMatchObject([{ code: 'unexpected-token', pos: { file: 'ch01/s01.bmd', line: 13, col: 3 } }])
  })

  it('reports exact syntax and semantic errors', () => {
    const symbols = makeSymbols()
    const base = { file: 's01.bmd', line: 4, col: 10 }
    const cases: { src: string; code: string; line: number; col: number }[] = [
      { src: '', code: 'empty-expression', line: 4, col: 10 },
      { src: '   ', code: 'empty-expression', line: 4, col: 10 },
      { src: '(card.thoughts', code: 'missing-paren', line: 4, col: 10 },
      { src: 'card.thoughts)', code: 'unexpected-token', line: 4, col: 23 },
      { src: 'card.thoughts and', code: 'unexpected-eof', line: 4, col: 27 },
      { src: 'not', code: 'unexpected-eof', line: 4, col: 13 },
      { src: 'law.mind = goal', code: 'unexpected-token', line: 4, col: 19 },
      { src: 'card.thoughts == true', code: 'unexpected-comparison', line: 4, col: 24 },
      { src: 'time.night == true', code: 'unexpected-comparison', line: 4, col: 21 },
      { src: 'seen.a7f3 == 1', code: 'unexpected-comparison', line: 4, col: 20 },
      { src: 'law.mind', code: 'missing-comparison', line: 4, col: 18 },
      { src: 'time.season', code: 'missing-comparison', line: 4, col: 21 },
      { src: 'run.n', code: 'missing-comparison', line: 4, col: 15 },
      { src: 'locale', code: 'missing-comparison', line: 4, col: 16 },
      { src: 'foo.bar', code: 'unknown-field', line: 4, col: 10 },
      { src: 'card.missing', code: 'unknown-card', line: 4, col: 10 },
      { src: 'law.missing == x', code: 'unknown-law', line: 4, col: 10 },
      { src: 'law.mind == maybe', code: 'unknown-law-value', line: 4, col: 22 },
      { src: 'time.season == monsoon', code: 'unknown-season', line: 4, col: 25 },
      { src: 'seen.BAD', code: 'invalid-id', line: 4, col: 15 },
      { src: 'marked.12', code: 'invalid-id', line: 4, col: 17 },
      { src: 'copied.c1', code: 'invalid-id', line: 4, col: 17 },
      { src: 'run.n == -1', code: 'invalid-value', line: 4, col: 19 },
      { src: 'run.n == 32768', code: 'invalid-value', line: 4, col: 19 },
      { src: 'run.n == 1.5', code: 'invalid-value', line: 4, col: 19 },
    ]
    for (const item of cases) {
      const compiled = compileExpr(item.src, symbols, base)
      expect(compiled.program, item.src).toBeNull()
      expect(compiled.errors[0], item.src).toMatchObject({
        code: item.code,
        pos: { file: 's01.bmd', line: item.line, col: item.col },
      })
    }
  })

  it('enforces EXPR_MAX_LENGTH and EXPR_MAX_STACK', () => {
    const symbols = makeSymbols()
    const tooLong = Array.from({ length: EXPR_MAX_LENGTH }, () => 'true').join(' and ')
    const longResult = compileExpr(tooLong, symbols)
    expect(longResult.program).toBeNull()
    expect(longResult.errors.some((e) => e.code === 'expr-too-long')).toBe(true)

    let deepExpr = 'true'
    for (let i = 0; i < EXPR_MAX_STACK + 1; i++) deepExpr = `true and (${deepExpr})`
    const deepResult = compileExpr(deepExpr, symbols)
    expect(deepResult.program).toBeNull()
    expect(deepResult.errors.some((e) => e.code === 'stack-overflow')).toBe(true)
  })
})

describe('expression compiler ↔ evaluator property tests', () => {
  const leafArb: fc.Arbitrary<ExprAst> = fc.oneof(
    fc.boolean().map((value): ExprAst => ({ kind: 'bool', value, offset: 0 })),
    fc.constantFrom(...CARD_IDS).map((id): ExprAst => ({ kind: 'card', id, offset: 0 })),
    fc.constantFrom(...LAWS).chain((law) =>
      fc.constantFrom(...law.values).map((value): ExprAst => ({ kind: 'lawEq', id: law.id, value, offset: 0, valueOffset: 0 })),
    ),
    fc.constant<ExprAst>({ kind: 'timeNight', offset: 0 }),
    fc.constantFrom(...SEASON_NAMES).map((value): ExprAst => ({ kind: 'seasonEq', value, offset: 0, valueOffset: 0 })),
    fc.integer({ min: 0, max: 5 }).map((n): ExprAst => ({ kind: 'runEq', raw: String(n), offset: 0, valueOffset: 0 })),
    fc.constantFrom(...BLOCK_IDS).map((id): ExprAst => ({ kind: 'seen', id, offset: 0, idOffset: 0 })),
    fc.constantFrom(...BLOCK_IDS).map((id): ExprAst => ({ kind: 'marked', id, offset: 0, idOffset: 0 })),
    fc.constantFrom(...FACT_IDS).map((id): ExprAst => ({ kind: 'fact', id, offset: 0, idOffset: 0 })),
    fc.tuple(fc.constantFrom(...FACT_IDS), fc.constantFrom(...FACT_VALUES)).map(
      ([id, value]): ExprAst => ({ kind: 'factEq', id, value, offset: 0, idOffset: 0, valueOffset: 0 }),
    ),
    fc.constantFrom(...CHAPTER_IDS).map((id): ExprAst => ({ kind: 'copied', id, offset: 0, idOffset: 0 })),
    fc.constantFrom(...LOCALES).map((value): ExprAst => ({ kind: 'localeEq', value, offset: 0, valueOffset: 0 })),
  )

  const exprArb: fc.Arbitrary<ExprAst> = fc.letrec((tie) => ({
    node: fc.oneof(
      { depthSize: 'small', maxDepth: 4 },
      leafArb,
      tie('node').map((operand): ExprAst => ({ kind: 'not', operand: operand as ExprAst, offset: 0 })),
      fc.tuple(tie('node'), tie('node')).map(
        ([left, right]): ExprAst => ({ kind: 'and', left: left as ExprAst, right: right as ExprAst, offset: 0 }),
      ),
      fc.tuple(tie('node'), tie('node')).map(
        ([left, right]): ExprAst => ({ kind: 'or', left: left as ExprAst, right: right as ExprAst, offset: 0 }),
      ),
    ),
  })).node

  const snapshotArb: fc.Arbitrary<ReaderSnapshot> = fc
    .record({
      cards: fc.integer({ min: 0, max: (1 << CARD_IDS.length) - 1 }),
      law0: fc.integer({ min: LAW_UNSET, max: 2 }),
      law1: fc.integer({ min: LAW_UNSET, max: 2 }),
      night: fc.boolean(),
      season: fc.integer({ min: 0, max: SEASON_NAMES.length - 1 }),
      runN: fc.integer({ min: 0, max: 5 }),
      locale: fc.constantFrom(...LOCALES),
      seen: fc.subarray([...BLOCK_IDS]),
      marked: fc.subarray([...BLOCK_IDS]),
      copied: fc.subarray([...CHAPTER_IDS]),
      factEntries: fc.subarray([...FACT_IDS]).chain((keys) =>
        fc.tuple(...keys.map((k) => fc.constantFrom(...FACT_VALUES).map((v): [string, string] => [k, v]))),
      ),
    })
    .map(
      (raw): ReaderSnapshot => ({
        cards: raw.cards,
        laws: new Uint8Array([raw.law0, raw.law1]),
        time: { night: raw.night, season: raw.season },
        runN: raw.runN,
        locale: raw.locale,
        decayStages: new Uint8Array(0),
        seen: new Set(raw.seen),
        marked: new Set(raw.marked),
        facts: new Map(raw.factEntries),
        copied: new Set(raw.copied),
        glossaryStage: 0,
      }),
    )

  it('matches the reference AST interpreter across random expressions and snapshots', () => {
    const symbols = makeSymbols()
    fc.assert(
      fc.property(exprArb, snapshotArb, (ast, snapshot) => {
        const printed = printExprAst(ast)
        const compiled = compileExpr(printed, symbols)
        expect(compiled.errors).toEqual([])
        expect(compiled.program).not.toBeNull()
        const program = compiled.program!
        expect(program.length).toBeLessThanOrEqual(EXPR_MAX_LENGTH)
        expect(compiled.peakStack).toBeLessThanOrEqual(EXPR_MAX_STACK)
        const actual = evaluate(program, snapshot, symbols.strings)
        const expected = evaluateExprAst(ast, snapshot, symbols)
        expect(actual).toBe(expected)
      }),
      { numRuns: 500 },
    )
  })
})
