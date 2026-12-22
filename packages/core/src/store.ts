import { MAX_READER_NAME, MAX_STORE_LEDGER, STORE_ACCOUNT_VERSION } from '@gbe/format'
import type { LedgerEntry, LedgerKind, OwnedBook, StoreAccount, StoreBook, StoreSeries } from '@gbe/format'

export type StoreRefusal = 'empty' | 'owned' | 'funds' | 'limit' | 'missing' | 'opened' | 'ledger-full'

export interface StoreResult {
  account: StoreAccount
  refusal: StoreRefusal | null
}

export interface StoreOffer {
  bookId: string
  price: number
}

const LEDGER_KINDS = new Set<string>(['opening', 'topup', 'purchase', 'return'])

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isAmount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

export function createStoreAccount(opening: number, now: number): StoreAccount {
  return {
    schemaVersion: STORE_ACCOUNT_VERSION, name: '', plate: 0, shelf: [],
    ledger: [{ kind: 'opening', bookId: null, amount: opening, at: now }],
  }
}

export function accountBalance(account: StoreAccount): number {
  let balance = 0
  for (const entry of account.ledger) balance += entry.amount
  return balance
}

export function ownedBook(account: StoreAccount, bookId: string): OwnedBook | null {
  return account.shelf.find(item => item.bookId === bookId) ?? null
}

function refuse(account: StoreAccount, refusal: StoreRefusal): StoreResult {
  return { account, refusal }
}

export function topUpAccount(account: StoreAccount, amount: number, limit: number, now: number): StoreResult {
  if (!isAmount(amount) || amount === 0 || accountBalance(account) + amount > limit) return refuse(account, 'limit')
  if (account.ledger.length >= MAX_STORE_LEDGER) return refuse(account, 'ledger-full')
  const ledger = [...account.ledger, { kind: 'topup' as const, bookId: null, amount, at: now }]
  return { account: { ...account, ledger }, refusal: null }
}

export function buyBooks(account: StoreAccount, offers: readonly StoreOffer[], now: number): StoreResult {
  if (!offers.length || offers.some(offer => !isAmount(offer.price))) return refuse(account, 'empty')
  if (new Set(offers.map(offer => offer.bookId)).size !== offers.length ||
      offers.some(offer => ownedBook(account, offer.bookId) !== null)) return refuse(account, 'owned')
  const total = offers.reduce((sum, offer) => sum + offer.price, 0)
  if (total > accountBalance(account)) return refuse(account, 'funds')
  if (account.ledger.length + offers.length > MAX_STORE_LEDGER) return refuse(account, 'ledger-full')
  const shelf = [...account.shelf]
  const ledger = [...account.ledger]
  for (const { bookId, price } of offers) {
    shelf.push({ bookId, paid: price, boughtAt: now, openedAt: null })
    ledger.push({ kind: 'purchase', bookId, amount: price === 0 ? 0 : -price, at: now })
  }
  return { account: { ...account, shelf, ledger }, refusal: null }
}

export function returnBook(account: StoreAccount, bookId: string, now: number): StoreResult {
  const owned = ownedBook(account, bookId)
  if (owned === null) return refuse(account, 'missing')
  if (owned.openedAt !== null) return refuse(account, 'opened')
  if (account.ledger.length >= MAX_STORE_LEDGER) return refuse(account, 'ledger-full')
  return {
    account: {
      ...account,
      shelf: account.shelf.filter(item => item !== owned),
      ledger: [...account.ledger, { kind: 'return', bookId, amount: owned.paid, at: now }],
    },
    refusal: null,
  }
}

export function markBookOpened(account: StoreAccount, bookId: string, now: number): StoreResult {
  const owned = ownedBook(account, bookId)
  if (owned === null) return refuse(account, 'missing')
  if (owned.openedAt !== null) return { account, refusal: null }
  const shelf = account.shelf.map(item => item === owned ? { ...item, openedAt: now } : item)
  return { account: { ...account, shelf }, refusal: null }
}

export function cleanReaderName(input: string): string {
  return Array.from(input.replace(/\p{C}/gu, ' ').replace(/\s+/gu, ' ').trim()).slice(0, MAX_READER_NAME).join('').trim()
}

export function seriesOffers(
  series: StoreSeries, books: readonly StoreBook[], account: StoreAccount,
): StoreOffer[] {
  const offers: StoreOffer[] = []
  for (const slug of series.books) {
    const book = books.find(item => item.slug === slug)
    if (book === undefined || ownedBook(account, book.bookId) !== null) continue
    offers.push({ bookId: book.bookId, price: Math.round(book.price * (100 - series.discount) / 100) })
  }
  return offers
}

function readLedger(value: unknown): LedgerEntry[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_STORE_LEDGER) return null
  const ledger: LedgerEntry[] = []
  let balance = 0
  for (const entry of value as unknown[]) {
    if (!isRecord(entry)) return null
    const { kind, bookId, amount, at } = entry as { [K in keyof LedgerEntry]: unknown }
    if (typeof kind !== 'string' || !LEDGER_KINDS.has(kind) || !isAmount(at) ||
        typeof amount !== 'number' || !Number.isSafeInteger(amount) || (kind === 'purchase' ? amount > 0 : amount < 0) ||
        (kind === 'purchase' || kind === 'return' ? typeof bookId !== 'string' || !bookId : bookId !== null)) return null
    balance += amount
    if (balance < 0) return null
    ledger.push({ kind: kind as LedgerKind, bookId: bookId as string | null, amount, at })
  }
  return ledger
}

function readShelf(value: unknown): OwnedBook[] | null {
  if (!Array.isArray(value) || value.length > MAX_STORE_LEDGER) return null
  const shelf: OwnedBook[] = []
  for (const item of value as unknown[]) {
    if (!isRecord(item)) return null
    const { bookId, paid, boughtAt, openedAt } = item as { [K in keyof OwnedBook]: unknown }
    if (typeof bookId !== 'string' || !bookId || !isAmount(paid) || !isAmount(boughtAt) ||
        (openedAt !== null && !isAmount(openedAt)) || shelf.some(owned => owned.bookId === bookId)) return null
    shelf.push({ bookId, paid, boughtAt, openedAt })
  }
  return shelf
}

export function readStoreAccount(value: unknown): StoreAccount | null {
  if (!isRecord(value) || value['schemaVersion'] !== STORE_ACCOUNT_VERSION) return null
  const { name, plate } = value as { name: unknown; plate: unknown }
  const shelf = readShelf(value['shelf'])
  const ledger = readLedger(value['ledger'])
  if (typeof name !== 'string' || cleanReaderName(name) !== name || !isAmount(plate) || !shelf || !ledger) return null
  return { schemaVersion: STORE_ACCOUNT_VERSION, name, plate, shelf, ledger }
}
