import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { MAX_ACTIVE_CARDS, SOURCE_FORMAT } from '@gbe/format'
import type { CardGroup, CardSource, DeckSource, PartId } from '@gbe/format'
import {
  getAvailableCards,
  preselectCards,
  requiredCardCount,
  swapSenseCard,
  toggleCard,
  validateCardSelection,
} from '../src/index.ts'

function makeCard(
  id: string,
  group: CardGroup,
  unlockPart: number,
  excludes: readonly string[] = [],
): CardSource {
  return {
    id,
    group,
    affectsText: group === 'text' || group === 'rule',
    unlockPart,
    excludes: excludes.slice(),
    title: { ru: id },
    blurb: { ru: id },
    preview: `preview-${id}`,
    presentationClass: group === 'view' ? `view-${id}` : group === 'sense' ? `sense-${id}` : null,
    audioBus: group === 'sense' ? `bus-${id}` : null,
  }
}

function makeFixtureDeck(): DeckSource {
  return {
    format: SOURCE_FORMAT,
    availableByPart: { '01': 8, '02': 12, '03': 16 },
    cards: [
      makeCard('c01', 'text', 1),
      makeCard('c02', 'text', 1, ['c03']),
      makeCard('c03', 'text', 1, ['c02']),
      makeCard('c04', 'text', 1),
      makeCard('c05', 'view', 1),
      makeCard('c06', 'view', 1),
      makeCard('c07', 'sense', 1),
      makeCard('c08', 'sense', 1),
      makeCard('c09', 'text', 2),
      makeCard('c10', 'view', 2),
      makeCard('c11', 'sense', 2),
      makeCard('c12', 'rule', 2),
      makeCard('c13', 'text', 3),
      makeCard('c14', 'view', 3),
      makeCard('c15', 'rule', 3),
      makeCard('c16', 'rule', 3),
    ],
  }
}

const GROUPS: readonly CardGroup[] = ['text', 'view', 'sense', 'rule']
const PARTS: readonly PartId[] = ['01', '02', '03']

const deckAndPartArb = fc
  .integer({ min: 0, max: 16 })
  .chain((count) => {
    const ids = Array.from({ length: count }, (_, i) => `k${String(i).padStart(2, '0')}`)
    return fc
      .record({
        groups: fc.array(fc.constantFrom(...GROUPS), { minLength: count, maxLength: count }),
        unlockParts: fc.array(fc.integer({ min: 1, max: 3 }), { minLength: count, maxLength: count }),
        cap1: fc.integer({ min: 0, max: count }),
        cap2: fc.integer({ min: 0, max: count }),
        cap3: fc.integer({ min: 0, max: count }),
        edgeMask: fc.array(fc.boolean(), {
          minLength: (count * (count - 1)) / 2,
          maxLength: (count * (count - 1)) / 2,
        }),
        partId: fc.constantFrom(...PARTS),
        unlockedAll: fc.boolean(),
      })
      .map((spec) => {
        const excludes: string[][] = Array.from({ length: count }, () => [])
        let idx = 0
        for (let i = 0; i < count; i++) {
          for (let j = i + 1; j < count; j++) {
            if (spec.edgeMask[idx]) {
              const a = ids[i]
              const b = ids[j]
              if (a !== undefined && b !== undefined) {
                excludes[i]?.push(b)
                excludes[j]?.push(a)
              }
            }
            idx++
          }
        }
        const caps = [spec.cap1, spec.cap2, spec.cap3].sort((a, b) => a - b)
        const deck: DeckSource = {
          format: SOURCE_FORMAT,
          availableByPart: {
            '01': caps[0] ?? 0,
            '02': caps[1] ?? 0,
            '03': caps[2] ?? 0,
          },
          cards: ids.map((id, i) =>
            makeCard(id, spec.groups[i] ?? 'text', spec.unlockParts[i] ?? 1, excludes[i] ?? []),
          ),
        }
        return { deck, ids, partId: spec.partId, unlockedAll: spec.unlockedAll }
      })
  })

describe('card selection rules', () => {
  it('filters availability by part, cap, invalid partId, and post-finale unlock', () => {
    const deck = makeFixtureDeck()
    expect(getAvailableCards(deck, '01')).toHaveLength(8)
    expect(getAvailableCards(deck, '02')).toHaveLength(12)
    expect(getAvailableCards(deck, '03')).toHaveLength(16)
    expect(getAvailableCards(deck, 'bad')).toEqual([])
    expect(getAvailableCards(deck, '1')).toEqual([])
    expect(getAvailableCards(deck, '01', true)).toHaveLength(16)

    const capped: DeckSource = { ...deck, availableByPart: { '01': 5, '02': 12, '03': 16 } }
    expect(getAvailableCards(capped, '01')).toHaveLength(5)
    expect(getAvailableCards(capped, '01', true)).toHaveLength(16)
  })

  it('validates size cap, duplicates, unknown cards, locked cards, and mutual exclusions', () => {
    const deck = makeFixtureDeck()
    expect(validateCardSelection(deck, ['c01', 'c02', 'c05', 'c07'], '01').ok).toBe(true)

    const unlockedFull = validateCardSelection(deck, ['c01', 'c05', 'c07', 'c13', 'c16'], '01', true)
    expect(unlockedFull.ok).toBe(false)
    expect(unlockedFull.errors.some((e) => e.code === 'too-many')).toBe(true)

    const dup = validateCardSelection(deck, ['c01', 'c01'], '01')
    expect(dup.errors.some((e) => e.code === 'duplicate' && e.cardId === 'c01')).toBe(true)

    const unknown = validateCardSelection(deck, ['missing'], '01')
    expect(unknown.errors.some((e) => e.code === 'unknown' && e.cardId === 'missing')).toBe(true)

    const locked = validateCardSelection(deck, ['c09'], '01')
    expect(locked.errors.some((e) => e.code === 'locked' && e.cardId === 'c09')).toBe(true)

    const excluded = validateCardSelection(deck, ['c02', 'c03'], '01')
    expect(excluded.errors.some((e) => e.code === 'excluded')).toBe(true)
  })

  it('preselects previous valid set and drops invalid, duplicate, conflicting, or excess IDs', () => {
    const deck = makeFixtureDeck()
    expect(preselectCards(deck, ['c01', 'c02', 'c05', 'c07'], '01')).toEqual(['c01', 'c02', 'c05', 'c07'])
    expect(preselectCards(deck, ['c09', 'c02', 'c02', 'c03', 'missing', 'c04', 'c05', 'c06'], '01')).toEqual([
      'c02',
      'c04',
      'c05',
      'c06',
    ])
    expect(preselectCards(deck, ['c09', 'c13', 'c15', 'c16', 'c01'], '01', true)).toEqual([
      'c09',
      'c13',
      'c15',
      'c16',
    ])
  })

  it('handles toggleCard add/remove and rejects excluded, locked, unknown, or excess additions', () => {
    const deck = makeFixtureDeck()
    const base = ['c01', 'c02', 'c05']
    const addOk = toggleCard(deck, base, 'c07', '01')
    expect(addOk.ok).toBe(true)
    expect(addOk.selection).toEqual(['c01', 'c02', 'c05', 'c07'])
    expect(base).toEqual(['c01', 'c02', 'c05'])

    const excl = toggleCard(deck, base, 'c03', '01')
    expect(excl.ok).toBe(false)
    expect(excl.error?.code).toBe('excluded')
    expect(excl.error?.otherCardId).toBe('c02')

    const tooMany = toggleCard(deck, ['c01', 'c02', 'c05', 'c07'], 'c08', '01')
    expect(tooMany.ok).toBe(false)
    expect(tooMany.error?.code).toBe('too-many')

    const locked = toggleCard(deck, base, 'c11', '01')
    expect(locked.ok).toBe(false)
    expect(locked.error?.code).toBe('locked')

    const unknown = toggleCard(deck, base, 'zzz', '01')
    expect(unknown.ok).toBe(false)
    expect(unknown.error?.code).toBe('unknown')

    const removed = toggleCard(deck, base, 'c02', '01')
    expect(removed.ok).toBe(true)
    expect(removed.selection).toEqual(['c01', 'c05'])
  })

  it('swaps Sense cards in place without affecting non-Sense slots', () => {
    const deck = makeFixtureDeck()
    const current = ['c01', 'c07', 'c05', 'c04']

    const swapped = swapSenseCard(deck, current, 'c07', 'c08', '01')
    expect(swapped.ok).toBe(true)
    expect(swapped.selection).toEqual(['c01', 'c08', 'c05', 'c04'])
    expect(current).toEqual(['c01', 'c07', 'c05', 'c04'])

    expect(swapSenseCard(deck, current, 'c07', 'c11', '01').error?.code).toBe('locked')
    expect(swapSenseCard(deck, current, 'c07', 'c11', '02').ok).toBe(true)
    expect(swapSenseCard(deck, current, 'c07', 'c11', '01', true).ok).toBe(true)
    expect(swapSenseCard(deck, current, 'c01', 'c08', '01').error?.code).toBe('not-sense')
    expect(swapSenseCard(deck, current, 'c07', 'c06', '01').error?.code).toBe('not-sense')
    expect(swapSenseCard(deck, current, 'c08', 'c11', '02').error?.code).toBe('not-selected')
    expect(swapSenseCard(deck, ['c07', 'c08'], 'c07', 'c08', '01').error?.code).toBe('already-selected')
    expect(swapSenseCard(deck, current, 'missing', 'c08', '01').error?.code).toBe('unknown')
  })
})

describe('card selection property tests', () => {
  it('preselectCards always yields a valid selection capped at MAX_ACTIVE_CARDS without mutating inputs', () => {
    fc.assert(
      fc.property(
        deckAndPartArb,
        fc.array(fc.string({ maxLength: 4 }), { maxLength: 10 }),
        ({ deck, ids, partId, unlockedAll }, extra) => {
          const deckSnapshot = JSON.stringify(deck)
          const rawPrev = ids.slice(0, 6).concat(extra)
          const prevSnapshot = rawPrev.slice()

          const selected = preselectCards(deck, rawPrev, partId, unlockedAll)
          expect(selected.length).toBeLessThanOrEqual(MAX_ACTIVE_CARDS)
          expect(validateCardSelection(deck, selected, partId, unlockedAll).ok).toBe(true)
          expect(rawPrev).toEqual(prevSnapshot)
          expect(JSON.stringify(deck)).toBe(deckSnapshot)
        },
      ),
      { numRuns: 150 },
    )
  })

  it('toggleCard and swapSenseCard preserve validity, immutability, and non-Sense slots', () => {
    fc.assert(
      fc.property(
        deckAndPartArb,
        fc.array(fc.nat(), { minLength: 1, maxLength: 12 }),
        ({ deck, ids, partId, unlockedAll }, picks) => {
          const deckSnapshot = JSON.stringify(deck)
          const allIds = ids.concat(['missing-card'])
          const byId = new Map(deck.cards.map((card) => [card.id, card]))
          let current: string[] = []

          for (const rawPick of picks) {
            const candidate = allIds[rawPick % allIds.length]
            if (candidate === undefined) continue
            const before = current.slice()
            const res = toggleCard(deck, current, candidate, partId, unlockedAll)
            expect(current).toEqual(before)
            if (res.ok) {
              expect(res.selection.length).toBeLessThanOrEqual(MAX_ACTIVE_CARDS)
              expect(validateCardSelection(deck, res.selection, partId, unlockedAll).ok).toBe(true)
              current = res.selection
            } else {
              expect(res.selection).toEqual(before)
              expect(res.error).not.toBeNull()
            }
          }

          if (current.length > 0 && allIds.length > 0) {
            const beforeSwap = current.slice()
            const removeId = beforeSwap[(picks[0] ?? 0) % beforeSwap.length] ?? ''
            const addId = allIds[(picks[0] ?? 0) % allIds.length] ?? ''
            const swapRes = swapSenseCard(deck, current, removeId, addId, partId, unlockedAll)
            expect(current).toEqual(beforeSwap)
            if (swapRes.ok) {
              expect(swapRes.selection.length).toBe(beforeSwap.length)
              expect(validateCardSelection(deck, swapRes.selection, partId, unlockedAll).ok).toBe(true)
              let changed = 0
              for (let i = 0; i < beforeSwap.length; i++) {
                const prevId = beforeSwap[i]
                const nextId = swapRes.selection[i]
                if (prevId !== nextId) {
                  changed++
                  expect(prevId !== undefined ? byId.get(prevId)?.group : undefined).toBe('sense')
                  expect(nextId !== undefined ? byId.get(nextId)?.group : undefined).toBe('sense')
                }
              }
              expect(changed).toBe(1)
            }
          }

          expect(JSON.stringify(deck)).toBe(deckSnapshot)
        },
      ),
      { numRuns: 150 },
    )
  })
})

describe('requiredCardCount', () => {
  it('asks for a full hand when the deck allows one', () => {
    expect(requiredCardCount(makeFixtureDeck(), '01')).toBe(MAX_ACTIVE_CARDS)
  })

  it('never asks for more cards than can be held together', () => {
    const deck: DeckSource = {
      format: SOURCE_FORMAT, availableByPart: { '01': 4 },
      cards: [makeCard('a', 'text', 1, ['b', 'c']), makeCard('b', 'text', 1, ['a']), makeCard('c', 'text', 1, ['a']), makeCard('d', 'view', 1)],
    }
    expect(requiredCardCount(deck, '01')).toBe(3)
    expect(requiredCardCount({ ...deck, cards: [] }, '01')).toBe(0)
  })
})
