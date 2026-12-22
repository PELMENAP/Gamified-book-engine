import { READER_META_FORMAT } from './book.ts'
import { MAX_CARDS } from './state.ts'

export const MAX_CARD_PREVIEW_LENGTH = 4096

export interface ReaderCardCost {
  addedWords: number
  removedWords: number
  netWords: number
  covered: boolean
}

export interface ReaderCardHint {
  cardId: string
  preview?: string
  cost?: ReaderCardCost
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function wordCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function decodeCost(value: unknown): ReaderCardCost {
  if (!record(value)) throw new Error('invalid-card-cost')
  const { addedWords, removedWords, covered, netWords } = value
  if (!wordCount(addedWords) || !wordCount(removedWords) || typeof netWords !== 'number' ||
      typeof covered !== 'boolean' || netWords !== addedWords - removedWords ||
      covered !== (addedWords > 0 || removedWords > 0)) throw new Error('invalid-card-cost')
  return { addedWords, removedWords, netWords, covered }
}

export function decodeReaderCardHints(meta: unknown) {
  if (!record(meta)) throw new Error('invalid-card-hints')
  const cardPreviews = new Map<string, string>()
  const cardCosts = new Map<string, ReaderCardCost>()
  const version = meta['metaFormat']
  if (version === undefined || version === 1 || version === 2) return { cardPreviews, cardCosts }
  const deck = meta['deck']
  const hints = meta['cardHints']
  if ((version !== 3 && version !== READER_META_FORMAT) || !record(deck) || !Array.isArray(deck['cards']) ||
      !Array.isArray(hints) || hints.length > MAX_CARDS || hints.length !== deck['cards'].length) {
    throw new Error('invalid-card-hints')
  }
  const ids = new Set<string>()
  for (let i = 0; i < hints.length; i++) {
    const card: unknown = deck['cards'][i]
    const hint: unknown = hints[i]
    if (!record(card) || !record(hint)) throw new Error('invalid-card-hint')
    const { cardId, preview, cost } = hint
    if (typeof cardId !== 'string' || !cardId || ids.has(cardId) || cardId !== card['id'] ||
        card['affectsText'] !== (cost !== undefined)) throw new Error('invalid-card-hint')
    ids.add(cardId)
    if (preview !== undefined) {
      if (typeof preview !== 'string' || preview.length > MAX_CARD_PREVIEW_LENGTH ||
          !preview.trim() || /[{}]/.test(preview)) throw new Error('invalid-card-preview')
      cardPreviews.set(cardId, preview)
    }
    if (cost !== undefined) cardCosts.set(cardId, decodeCost(cost))
  }
  return { cardPreviews, cardCosts }
}
