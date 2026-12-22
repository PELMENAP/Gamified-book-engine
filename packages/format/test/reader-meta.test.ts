import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  decodeReaderCardHints, decodeReaderLabels, isInterrogations, isReaderPortrait, localizedReaderLabels, READER_META_FORMAT,
} from '../src/index.ts'

const cost = { addedWords: 3, removedWords: 1, netWords: 2, covered: true }
const hints = {
  metaFormat: READER_META_FORMAT,
  deck: { cards: [{ id: 'a', affectsText: true }, { id: 'b', affectsText: false }] },
  cardHints: [{ cardId: 'a', preview: 'Example', cost }, { cardId: 'b' }],
}
const labels = {
  metaFormat: READER_META_FORMAT, defaultLocale: 'ru', locales: ['ru', 'en'],
  labels: { speakers: [{ index: 2, text: { ru: 'Гость', en: 'Guest' } }], themes: [] },
}
const portrait = {
  neutral: 'The end.',
  claims: [{ id: 'c', theme: 't', stat: 'seen', operator: '>=', threshold: 3, text: 'Seen {stat.t.seen}.', reject: 'Sorry.' }],
  themes: [{ id: 't', chapters: [{ chapter: 'ch01', blocks: ['m001'] }] }],
}
const laws = new Map([['axis', ['one', 'two']]])
const question = {
  id: 'q', with: 'guide', blockId: 'm001', question: 'Why?',
  answers: [
    { id: 'a', text: 'A', witness: false, law: { id: 'axis', value: 'one' }, facts: {} },
    { id: 'b', text: 'B', witness: false, law: { id: 'axis', value: 'two' }, facts: {} },
  ],
}

describe('card hints', () => {
  it('decodes previews and costs, and accepts older metadata without them', () => {
    const { cardPreviews, cardCosts } = decodeReaderCardHints(hints)
    expect([...cardPreviews]).toEqual([['a', 'Example']])
    expect([...cardCosts]).toEqual([['a', cost]])
    expect(decodeReaderCardHints({ metaFormat: 2 }).cardCosts.size).toBe(0)
  })

  it.each([
    ['another order', { ...hints, cardHints: [...hints.cardHints].reverse() }],
    ['a missing cost', { ...hints, cardHints: [{ cardId: 'a' }, { cardId: 'b' }] }],
    ['a wrong total', { ...hints, cardHints: [{ cardId: 'a', cost: { ...cost, netWords: 3 } }, { cardId: 'b' }] }],
    ['markup in a preview', { ...hints, cardHints: [{ cardId: 'a', preview: '{x}', cost }, { cardId: 'b' }] }],
    ['a future version', { ...hints, metaFormat: READER_META_FORMAT + 1 }],
  ])('rejects %s', (_name, value) => {
    expect(() => decodeReaderCardHints(value)).toThrow()
  })
})

describe('reader labels', () => {
  it('uses the chosen locale and falls back to the default one', () => {
    const decoded = decodeReaderLabels(labels)!
    expect(localizedReaderLabels(decoded, 'en', 'ru').speakerLabels[2]).toBe('Guest')
    expect(localizedReaderLabels(decoded, 'de', 'ru').speakerLabels[2]).toBe('Гость')
    expect(decodeReaderLabels({ metaFormat: 3 })).toBeUndefined()
  })

  it.each([
    ['a missing locale', [{ index: 0, text: { ru: 'x' } }]],
    ['a repeated index', [{ index: 0, text: { ru: 'x', en: 'x' } }, { index: 0, text: { ru: 'y', en: 'y' } }]],
    ['a control character', [{ index: 0, text: { ru: 'x\u0000', en: 'x' } }]],
    ['a negative index', [{ index: -1, text: { ru: 'x', en: 'x' } }]],
  ])('rejects %s', (_name, speakers) => {
    expect(() => decodeReaderLabels({ ...labels, labels: { speakers, themes: [] } })).toThrow()
  })
})

describe('portrait and interrogation metadata', () => {
  it('accepts valid records', () => {
    expect(isReaderPortrait(portrait, ['ch01'])).toBe(true)
    expect(isInterrogations([question], laws, ['m001'])).toBe(true)
  })

  it.each([
    ['a chapter outside the book', { ...portrait }, ['ch02']],
    ['an unknown theme', { ...portrait, themes: [] }, ['ch01']],
    ['an unresolved statistic', { ...portrait, claims: [{ ...portrait.claims[0], text: '{stat.other.seen}' }] }, ['ch01']],
    ['a negative threshold', { ...portrait, claims: [{ ...portrait.claims[0], threshold: -1 }] }, ['ch01']],
    ['an empty neutral text', { ...portrait, neutral: ' ' }, ['ch01']],
  ])('rejects a portrait with %s', (_name, value, order) => {
    expect(isReaderPortrait(value, order)).toBe(false)
  })

  it.each([
    ['an unknown block', [question], ['m002']],
    ['a law value nobody can choose', [{ ...question, answers: [question.answers[0], { ...question.answers[0], id: 'c' }] }], ['m001']],
    ['one answer', [{ ...question, answers: [question.answers[0]] }], ['m001']],
    ['a repeated question', [question, question], ['m001']],
    ['a prototype name', [{ ...question, id: 'constructor' }], ['m001']],
  ])('rejects an interrogation with %s', (_name, value, blocks) => {
    expect(isInterrogations(value, laws, blocks)).toBe(false)
  })

  it('never throws for arbitrary input', () => {
    fc.assert(fc.property(fc.anything(), value => {
      expect(typeof isReaderPortrait(value, ['ch01'])).toBe('boolean')
      expect(typeof isInterrogations(value, laws, ['m001'])).toBe('boolean')
    }))
  })
})
