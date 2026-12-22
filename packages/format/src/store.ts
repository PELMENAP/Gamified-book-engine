export const STORE_CATALOG_FORMAT = 1
export const STORE_ACCOUNT_VERSION = 1
export const STORE_SLUG_PATTERN = /^[a-z][a-z0-9-]{0,47}$/
export const STORE_CLOTHS = ['moss', 'ink', 'ochre', 'plum', 'coal', 'olive'] as const
export const STORE_BINDINGS = ['plate', 'band', 'frame'] as const
export const MAX_STORE_LEDGER = 1000
export const MAX_READER_NAME = 40

export type StoreCloth = (typeof STORE_CLOTHS)[number]
export type StoreBinding = (typeof STORE_BINDINGS)[number]

export interface StoreBookSource {
  slug: string
  source: string
  title: string
  subtitle: string
  annotation: string
  price: number
  cloth: StoreCloth
  binding: StoreBinding
}

export interface StoreSeries {
  id: string
  title: string
  note: string
  discount: number
  books: string[]
}

export interface StoreTerms {
  name: string
  currency: string
  opening: number
  topUp: number
  limit: number
}

export interface StoreSource extends StoreTerms {
  format: number
  books: StoreBookSource[]
  series: StoreSeries[]
}

export interface StoreBook extends Omit<StoreBookSource, 'source'> {
  bookId: string
  author: string
  parts: number
  chapters: number
  cards: number
  publicKey: JsonWebKeyWithId
}

export interface JsonWebKeyWithId {
  kid: string
  kty?: string
  crv?: string
  x?: string
  y?: string
}

export interface StoreCatalog extends StoreTerms {
  format: number
  books: StoreBook[]
  series: StoreSeries[]
}

export type LedgerKind = 'opening' | 'topup' | 'purchase' | 'return'

export interface LedgerEntry {
  kind: LedgerKind
  bookId: string | null
  amount: number
  at: number
}

export interface OwnedBook {
  bookId: string
  paid: number
  boughtAt: number
  openedAt: number | null
}

export interface StoreAccount {
  schemaVersion: number
  name: string
  plate: number
  shelf: OwnedBook[]
  ledger: LedgerEntry[]
}
