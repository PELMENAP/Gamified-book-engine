import { MAX_ACTIVE_CARDS, PART_ID_PATTERN } from '@gbe/format'
import type { CardId, CardSource, DeckSource, PartId } from '@gbe/format'

export type CardValidationErrorCode = 'too-many' | 'duplicate' | 'unknown' | 'locked' | 'excluded'
export type CardChangeErrorCode = CardValidationErrorCode | 'not-sense' | 'not-selected' | 'already-selected'

export interface CardValidationError {
  code: CardValidationErrorCode
  cardId?: CardId
  otherCardId?: CardId
  message: string
}

export interface CardValidationResult {
  ok: boolean
  errors: CardValidationError[]
}

export interface CardChangeError {
  code: CardChangeErrorCode
  cardId?: CardId
  otherCardId?: CardId
  message: string
}

export interface CardChangeResult {
  ok: boolean
  selection: CardId[]
  error: CardChangeError | null
}

function parsePartNumber(partId: PartId): number | null {
  if (!PART_ID_PATTERN.test(partId)) return null
  return Number.parseInt(partId, 10)
}

function cardsExclude(a: CardSource, b: CardSource): boolean {
  return a.excludes.includes(b.id) || b.excludes.includes(a.id)
}

function indexDeck(deck: DeckSource): Map<CardId, CardSource> {
  const byId = new Map<CardId, CardSource>()
  for (let i = 0; i < deck.cards.length; i++) {
    const card = deck.cards[i]
    if (card !== undefined && !byId.has(card.id)) byId.set(card.id, card)
  }
  return byId
}

export function getAvailableCards(deck: DeckSource, partId: PartId, unlockedAll = false): CardSource[] {
  if (unlockedAll) return deck.cards.slice()
  const partNumber = parsePartNumber(partId)
  if (partNumber === null) return []
  const eligible: CardSource[] = []
  for (let i = 0; i < deck.cards.length; i++) {
    const card = deck.cards[i]
    if (card !== undefined && card.unlockPart <= partNumber) eligible.push(card)
  }
  if (Object.prototype.hasOwnProperty.call(deck.availableByPart, partId)) {
    const cap = deck.availableByPart[partId]
    if (cap !== undefined && Number.isInteger(cap) && cap >= 0 && eligible.length > cap) {
      return eligible.slice(0, cap)
    }
  }
  return eligible
}

function largestHand(cards: readonly CardSource[], from: number, hand: CardSource[]): number {
  let best = hand.length
  for (let i = from; i < cards.length && best < MAX_ACTIVE_CARDS; i++) {
    const card = cards[i]
    if (card === undefined || hand.some((held) => cardsExclude(held, card))) continue
    hand.push(card)
    best = Math.max(best, largestHand(cards, i + 1, hand))
    hand.pop()
  }
  return best
}

export function requiredCardCount(deck: DeckSource, partId: PartId, unlockedAll = false): number {
  return largestHand(getAvailableCards(deck, partId, unlockedAll), 0, [])
}

export function validateCardSelection(
  deck: DeckSource,
  selection: readonly CardId[],
  partId: PartId,
  unlockedAll = false,
): CardValidationResult {
  const byId = indexDeck(deck)
  const available = getAvailableCards(deck, partId, unlockedAll)
  const availableIds = new Set<CardId>()
  for (let i = 0; i < available.length; i++) {
    const card = available[i]
    if (card !== undefined) availableIds.add(card.id)
  }

  const errors: CardValidationError[] = []
  if (selection.length > MAX_ACTIVE_CARDS) {
    errors.push({
      code: 'too-many',
      message: `selection exceeds maximum of ${MAX_ACTIVE_CARDS} cards`,
    })
  }

  const seenIds = new Set<CardId>()
  const seenCards: CardSource[] = []
  for (let i = 0; i < selection.length; i++) {
    const cardId = selection[i]
    if (cardId === undefined) continue
    if (seenIds.has(cardId)) {
      errors.push({ code: 'duplicate', cardId, message: `duplicate card ${cardId}` })
      continue
    }
    const card = byId.get(cardId)
    if (card === undefined) {
      errors.push({ code: 'unknown', cardId, message: `unknown card ${cardId}` })
      continue
    }
    if (!availableIds.has(cardId)) {
      errors.push({ code: 'locked', cardId, message: `card ${cardId} is locked for part ${partId}` })
    }
    for (let j = 0; j < seenCards.length; j++) {
      const prev = seenCards[j]
      if (prev !== undefined && cardsExclude(prev, card)) {
        errors.push({
          code: 'excluded',
          cardId,
          otherCardId: prev.id,
          message: `card ${cardId} excludes ${prev.id}`,
        })
      }
    }
    seenIds.add(cardId)
    seenCards.push(card)
  }

  return { ok: errors.length === 0, errors }
}

export function preselectCards(
  deck: DeckSource,
  previousSelection: readonly CardId[],
  partId: PartId,
  unlockedAll = false,
): CardId[] {
  const available = getAvailableCards(deck, partId, unlockedAll)
  const availableById = new Map<CardId, CardSource>()
  for (let i = 0; i < available.length; i++) {
    const card = available[i]
    if (card !== undefined && !availableById.has(card.id)) availableById.set(card.id, card)
  }

  const result: CardId[] = []
  const resultCards: CardSource[] = []
  const used = new Set<CardId>()
  for (let i = 0; i < previousSelection.length; i++) {
    if (result.length >= MAX_ACTIVE_CARDS) break
    const cardId = previousSelection[i]
    if (cardId === undefined || used.has(cardId)) continue
    const card = availableById.get(cardId)
    if (card === undefined) continue
    let conflicts = false
    for (let j = 0; j < resultCards.length; j++) {
      const prev = resultCards[j]
      if (prev !== undefined && cardsExclude(prev, card)) {
        conflicts = true
        break
      }
    }
    if (conflicts) continue
    used.add(cardId)
    resultCards.push(card)
    result.push(cardId)
  }
  return result
}

function rejectChange(
  selection: readonly CardId[],
  code: CardChangeErrorCode,
  message: string,
  cardId?: CardId,
  otherCardId?: CardId,
): CardChangeResult {
  const error: CardChangeError = { code, message }
  if (cardId !== undefined) error.cardId = cardId
  if (otherCardId !== undefined) error.otherCardId = otherCardId
  return { ok: false, selection: selection.slice(), error }
}

export function toggleCard(
  deck: DeckSource,
  currentSelection: readonly CardId[],
  cardId: CardId,
  partId: PartId,
  unlockedAll = false,
): CardChangeResult {
  if (currentSelection.includes(cardId)) {
    return {
      ok: true,
      selection: currentSelection.filter((id) => id !== cardId),
      error: null,
    }
  }

  const byId = indexDeck(deck)
  const card = byId.get(cardId)
  if (card === undefined) {
    return rejectChange(currentSelection, 'unknown', `unknown card ${cardId}`, cardId)
  }

  const available = getAvailableCards(deck, partId, unlockedAll)
  let isAvailable = false
  for (let i = 0; i < available.length; i++) {
    if (available[i]?.id === cardId) {
      isAvailable = true
      break
    }
  }
  if (!isAvailable) {
    return rejectChange(currentSelection, 'locked', `card ${cardId} is locked for part ${partId}`, cardId)
  }

  for (let i = 0; i < currentSelection.length; i++) {
    const otherId = currentSelection[i]
    if (otherId === undefined) continue
    const other = byId.get(otherId)
    if (other !== undefined && cardsExclude(other, card)) {
      return rejectChange(currentSelection, 'excluded', `card ${cardId} excludes ${other.id}`, cardId, other.id)
    }
  }

  if (currentSelection.length >= MAX_ACTIVE_CARDS) {
    return rejectChange(currentSelection, 'too-many', `selection exceeds maximum of ${MAX_ACTIVE_CARDS} cards`, cardId)
  }

  const next = currentSelection.slice()
  next.push(cardId)
  const check = validateCardSelection(deck, next, partId, unlockedAll)
  const firstError = check.errors[0]
  if (!check.ok && firstError !== undefined) {
    return rejectChange(currentSelection, firstError.code, firstError.message, firstError.cardId, firstError.otherCardId)
  }
  return { ok: true, selection: next, error: null }
}

export function swapSenseCard(
  deck: DeckSource,
  currentSelection: readonly CardId[],
  removeCardId: CardId,
  addCardId: CardId,
  partId: PartId,
  unlockedAll = false,
): CardChangeResult {
  const byId = indexDeck(deck)
  const removeCard = byId.get(removeCardId)
  if (removeCard === undefined) {
    return rejectChange(currentSelection, 'unknown', `unknown card ${removeCardId}`, removeCardId)
  }
  const addCard = byId.get(addCardId)
  if (addCard === undefined) {
    return rejectChange(currentSelection, 'unknown', `unknown card ${addCardId}`, addCardId)
  }
  if (removeCard.group !== 'sense') {
    return rejectChange(currentSelection, 'not-sense', `card ${removeCardId} is not a sense card`, removeCardId)
  }
  if (addCard.group !== 'sense') {
    return rejectChange(currentSelection, 'not-sense', `card ${addCardId} is not a sense card`, addCardId)
  }

  const removeIndex = currentSelection.indexOf(removeCardId)
  if (removeIndex === -1) {
    return rejectChange(currentSelection, 'not-selected', `card ${removeCardId} is not selected`, removeCardId)
  }
  if (currentSelection.includes(addCardId)) {
    return rejectChange(currentSelection, 'already-selected', `card ${addCardId} is already selected`, addCardId)
  }

  const available = getAvailableCards(deck, partId, unlockedAll)
  let isAvailable = false
  for (let i = 0; i < available.length; i++) {
    if (available[i]?.id === addCardId) {
      isAvailable = true
      break
    }
  }
  if (!isAvailable) {
    return rejectChange(currentSelection, 'locked', `card ${addCardId} is locked for part ${partId}`, addCardId)
  }

  for (let i = 0; i < currentSelection.length; i++) {
    if (i === removeIndex) continue
    const otherId = currentSelection[i]
    if (otherId === undefined) continue
    const other = byId.get(otherId)
    if (other !== undefined && cardsExclude(other, addCard)) {
      return rejectChange(currentSelection, 'excluded', `card ${addCardId} excludes ${other.id}`, addCardId, other.id)
    }
  }

  const next = currentSelection.slice()
  next[removeIndex] = addCardId
  const check = validateCardSelection(deck, next, partId, unlockedAll)
  const firstError = check.errors[0]
  if (!check.ok && firstError !== undefined) {
    return rejectChange(currentSelection, firstError.code, firstError.message, firstError.cardId, firstError.otherCardId)
  }
  return { ok: true, selection: next, error: null }
}
