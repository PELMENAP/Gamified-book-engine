import {
  EXPR_MAX_LENGTH,
  EXPR_MAX_STACK,
  LAW_UNSET,
  OP_AND,
  OP_CARD,
  OP_COPIED,
  OP_COUNT,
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
  SEASON_AUTUMN,
  SEASON_WINTER,
} from '@gbe/format'
import type { ReaderSnapshot } from '@gbe/format'
import { describe, expect, it } from 'vitest'
import { evaluate } from '../src/index.ts'

function baseSnapshot(overrides: Partial<ReaderSnapshot> = {}): ReaderSnapshot {
  return {
    cards: 0,
    laws: new Uint8Array([LAW_UNSET, 2]),
    time: { night: false, season: SEASON_WINTER },
    runN: 1,
    locale: 'ru',
    decayStages: new Uint8Array(0),
    seen: new Set(),
    marked: new Set(),
    facts: new Map(),
    copied: new Set(),
    glossaryStage: 0,
    ...overrides,
  }
}

describe('evaluate opcodes', () => {
  const strings = ['a7f3', 'b19c', 'door', 'open', 'ch03', 'en', 'ru']

  it('evaluates literal booleans and logical operators', () => {
    const snap = baseSnapshot()
    expect(evaluate(Int16Array.from([OP_TRUE]), snap, strings)).toBe(true)
    expect(evaluate(Int16Array.from([OP_FALSE]), snap, strings)).toBe(false)
    expect(evaluate(Int16Array.from([OP_TRUE, OP_NOT]), snap, strings)).toBe(false)
    expect(evaluate(Int16Array.from([OP_FALSE, OP_NOT]), snap, strings)).toBe(true)
    expect(evaluate(Int16Array.from([OP_TRUE, OP_FALSE, OP_AND]), snap, strings)).toBe(false)
    expect(evaluate(Int16Array.from([OP_TRUE, OP_TRUE, OP_AND]), snap, strings)).toBe(true)
    expect(evaluate(Int16Array.from([OP_FALSE, OP_TRUE, OP_OR]), snap, strings)).toBe(true)
    expect(evaluate(Int16Array.from([OP_FALSE, OP_FALSE, OP_OR]), snap, strings)).toBe(false)
  })

  it('evaluates card bitmask including bit 0, bit 31 and out-of-range guards', () => {
    const snap = baseSnapshot({ cards: 1 | (1 << 31) })
    expect(evaluate(Int16Array.from([OP_CARD, 0]), snap, strings)).toBe(true)
    expect(evaluate(Int16Array.from([OP_CARD, 1]), snap, strings)).toBe(false)
    expect(evaluate(Int16Array.from([OP_CARD, 31]), snap, strings)).toBe(true)
    expect(evaluate(Int16Array.from([OP_CARD, -1]), snap, strings)).toBe(false)
    expect(evaluate(Int16Array.from([OP_CARD, 32]), snap, strings)).toBe(false)
  })

  it('evaluates laws and never matches LAW_UNSET', () => {
    const snap = baseSnapshot({ laws: new Uint8Array([LAW_UNSET, 2]) })
    expect(evaluate(Int16Array.from([OP_LAW_EQ, 0, 0]), snap, strings)).toBe(false)
    expect(evaluate(Int16Array.from([OP_LAW_EQ, 0, 1]), snap, strings)).toBe(false)
    expect(evaluate(Int16Array.from([OP_LAW_EQ, 1, 2]), snap, strings)).toBe(true)
    expect(evaluate(Int16Array.from([OP_LAW_EQ, 1, 1]), snap, strings)).toBe(false)
    expect(evaluate(Int16Array.from([OP_LAW_EQ, 5, 1]), snap, strings)).toBe(false)
    expect(evaluate(Int16Array.from([OP_LAW_EQ, -1, 1]), snap, strings)).toBe(false)
  })

  it('evaluates time, run, sets, facts and locale opcodes', () => {
    const snap = baseSnapshot({
      time: { night: true, season: SEASON_AUTUMN },
      runN: 2,
      locale: 'en',
      seen: new Set(['a7f3']),
      marked: new Set(['b19c']),
      facts: new Map([['door', 'open']]),
      copied: new Set(['ch03']),
    })
    expect(evaluate(Int16Array.from([OP_TIME_NIGHT]), snap, strings)).toBe(true)
    expect(evaluate(Int16Array.from([OP_SEASON_EQ, SEASON_AUTUMN]), snap, strings)).toBe(true)
    expect(evaluate(Int16Array.from([OP_SEASON_EQ, SEASON_WINTER]), snap, strings)).toBe(false)
    expect(evaluate(Int16Array.from([OP_RUN_EQ, 2]), snap, strings)).toBe(true)
    expect(evaluate(Int16Array.from([OP_RUN_EQ, 1]), snap, strings)).toBe(false)
    expect(evaluate(Int16Array.from([OP_SEEN, 0]), snap, strings)).toBe(true)
    expect(evaluate(Int16Array.from([OP_SEEN, 1]), snap, strings)).toBe(false)
    expect(evaluate(Int16Array.from([OP_SEEN, 99]), snap, strings)).toBe(false)
    expect(evaluate(Int16Array.from([OP_MARKED, 1]), snap, strings)).toBe(true)
    expect(evaluate(Int16Array.from([OP_MARKED, 0]), snap, strings)).toBe(false)
    expect(evaluate(Int16Array.from([OP_FACT, 2]), snap, strings)).toBe(true)
    expect(evaluate(Int16Array.from([OP_FACT, 0]), snap, strings)).toBe(false)
    expect(evaluate(Int16Array.from([OP_FACT_EQ, 2, 3]), snap, strings)).toBe(true)
    expect(evaluate(Int16Array.from([OP_FACT_EQ, 2, 4]), snap, strings)).toBe(false)
    expect(evaluate(Int16Array.from([OP_FACT_EQ, 2, 99]), snap, strings)).toBe(false)
    expect(evaluate(Int16Array.from([OP_COPIED, 4]), snap, strings)).toBe(true)
    expect(evaluate(Int16Array.from([OP_COPIED, 0]), snap, strings)).toBe(false)
    expect(evaluate(Int16Array.from([OP_LOCALE_EQ, 5]), snap, strings)).toBe(true)
    expect(evaluate(Int16Array.from([OP_LOCALE_EQ, 6]), snap, strings)).toBe(false)
    expect(evaluate(Int16Array.from([OP_LOCALE_EQ, -1]), snap, strings)).toBe(false)
  })
})

describe('evaluate fails closed on malformed bytecode', () => {
  const snap = baseSnapshot()

  it('rejects empty, oversized, unknown-opcode and truncated programs', () => {
    expect(evaluate(new Int16Array(0), snap, [])).toBe(false)
    expect(evaluate(new Int16Array(EXPR_MAX_LENGTH + 1).fill(OP_TRUE), snap, [])).toBe(false)
    expect(evaluate(Int16Array.from([0]), snap, [])).toBe(false)
    expect(evaluate(Int16Array.from([OP_COUNT]), snap, [])).toBe(false)
    expect(evaluate(Int16Array.from([-5]), snap, [])).toBe(false)
    expect(evaluate(Int16Array.from([OP_CARD]), snap, [])).toBe(false)
    expect(evaluate(Int16Array.from([OP_LAW_EQ, 0]), snap, [])).toBe(false)
    expect(evaluate(Int16Array.from([OP_FACT_EQ, 0]), snap, [])).toBe(false)
  })

  it('rejects stack underflow, overflow and leftover stack entries', () => {
    expect(evaluate(Int16Array.from([OP_NOT]), snap, [])).toBe(false)
    expect(evaluate(Int16Array.from([OP_TRUE, OP_AND]), snap, [])).toBe(false)
    expect(evaluate(Int16Array.from([OP_TRUE, OP_OR]), snap, [])).toBe(false)
    expect(evaluate(Int16Array.from([OP_TRUE, OP_TRUE]), snap, [])).toBe(false)
    expect(evaluate(new Int16Array(EXPR_MAX_STACK + 1).fill(OP_TRUE), snap, [])).toBe(false)
  })
})
