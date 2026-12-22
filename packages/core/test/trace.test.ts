import fc from 'fast-check'
import {
  TRACE_FLAG_CLOSING, TRACE_FLAG_HIGHLIGHT, TRACE_FLAG_PAUSE, TRACE_FORMAT, TRACE_MAX_ENTRIES,
} from '@gbe/format'
import type { DeckSource } from '@gbe/format'
import { describe, expect, it } from 'vitest'
import { validateSceneCode, validateTraceCode, type SceneScope } from '../src/index.ts'

const deck: DeckSource = {
  format: 1,
  availableByPart: { '01': 1 },
  cards: [{
    id: 'alpha', group: 'text', affectsText: true, unlockPart: 1, excludes: [], title: { ru: 'Alpha' },
    blurb: { ru: 'Alpha' }, preview: 'previews/alpha.bmd', presentationClass: null, audioBus: null,
  }],
}
const scope: SceneScope = {
  bookId: 'book', contentVersion: 2, chapterId: 'ch01', seenScenes: new Set(['ch01.s01']), deck,
  laws: [{ id: 'axis', values: ['first', 'second'], title: { ru: 'Axis' } }],
}
const edition = { format: TRACE_FORMAT, bookId: 'book', contentVersion: 2 }
const trace = { ...edition, entries: [{ block: 'm001', flags: TRACE_FLAG_HIGHLIGHT }, { block: 'm002', flags: TRACE_FLAG_CLOSING }] }
const scene = { ...edition, scene: 'ch01.s01', cards: ['alpha'], laws: { axis: 'first' } }

describe('trace codes', () => {
  it('returns a clean copy of a valid code', () => {
    const result = validateTraceCode(trace, scope)
    expect(result).toEqual(trace)
    expect(result?.entries).not.toBe(trace.entries)
  })

  it.each([
    ['another book', { ...trace, bookId: 'other' }],
    ['another edition', { ...trace, contentVersion: 3 }],
    ['another format', { ...trace, format: TRACE_FORMAT + 1 }],
    ['an extra field', { ...trace, note: 'text' }],
    ['no entries', { ...trace, entries: [] }],
    ['too many entries', { ...trace, entries: Array.from({ length: TRACE_MAX_ENTRIES + 1 }, (_, i) => ({ block: 'm' + i, flags: 1 })) }],
    ['a repeated block', { ...trace, entries: [trace.entries[0], trace.entries[0]] }],
    ['two closing marks', { ...trace, entries: [{ block: 'm001', flags: TRACE_FLAG_CLOSING }, { block: 'm002', flags: TRACE_FLAG_CLOSING }] }],
    ['an unknown flag', { ...trace, entries: [{ block: 'm001', flags: (TRACE_FLAG_HIGHLIGHT | TRACE_FLAG_PAUSE | TRACE_FLAG_CLOSING) + 1 }] }],
    ['an empty mask', { ...trace, entries: [{ block: 'm001', flags: 0 }] }],
    ['book text in an entry', { ...trace, entries: [{ block: 'm001', flags: 1, text: 'words' }] }],
    ['an invalid block', { ...trace, entries: [{ block: '<b>', flags: 1 }] }],
    ['a class instance', Object.assign(new Date(0), trace)],
  ])('rejects %s', (_name, value) => {
    expect(validateTraceCode(value, scope)).toBeNull()
  })

  it('never throws and never adds fields for arbitrary input', () => {
    const near = fc.record({
      format: fc.constantFrom(TRACE_FORMAT, 0), bookId: fc.constantFrom('book', ''), contentVersion: fc.constantFrom(2, 0),
      entries: fc.array(fc.record({ block: fc.oneof(fc.constantFrom('m001', 'm002'), fc.string()), flags: fc.integer({ min: -1, max: 9 }) })),
    })
    fc.assert(fc.property(fc.oneof(fc.anything(), near), value => {
      const result = validateTraceCode(value, scope)
      if (result) expect(result).toEqual(value)
    }))
  })
})

describe('scene codes', () => {
  it('accepts a scene the reader has already seen', () => {
    expect(validateSceneCode(scene, scope)).toEqual(scene)
    expect(validateSceneCode({ ...scene, cards: [], laws: {} }, scope)).toEqual({ ...scene, cards: [], laws: {} })
  })

  it.each([
    ['an unread scene', { ...scene, scene: 'ch01.s02' }],
    ['a scene of another chapter', { ...scene, scene: 'ch02.s01' }],
    ['an unknown card', { ...scene, cards: ['beta'] }],
    ['a repeated card', { ...scene, cards: ['alpha', 'alpha'] }],
    ['an unknown law', { ...scene, laws: { other: 'first' } }],
    ['an unknown value', { ...scene, laws: { axis: 'third' } }],
    ['a prototype key', { ...scene, laws: JSON.parse('{"__proto__":"first"}') }],
  ])('rejects %s', (_name, value) => {
    expect(validateSceneCode(value, scope)).toBeNull()
  })

  it('never throws for arbitrary input', () => {
    const near = fc.record({
      format: fc.constant(TRACE_FORMAT), bookId: fc.constant('book'), contentVersion: fc.constant(2),
      scene: fc.constantFrom('ch01.s01', 'ch02.s01'), cards: fc.array(fc.anything()), laws: fc.anything(),
    })
    fc.assert(fc.property(fc.oneof(fc.anything(), near), value => {
      const result = validateSceneCode(value, scope)
      if (result) expect(scope.seenScenes.has(result.scene)).toBe(true)
    }))
  })
})
