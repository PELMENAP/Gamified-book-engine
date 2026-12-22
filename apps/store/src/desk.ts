import {
  buyBooks, cleanReaderName, createStoreAccount, markBookOpened, migrateSave, ownedBook, readStoreAccount, returnBook,
  topUpAccount, type StoreOffer, type StoreRefusal, type StoreResult,
} from '@gbe/core'
import { STORE_CATALOG_FORMAT, type SaveFile, type StoreAccount, type StoreBook, type StoreCatalog } from '@gbe/format'
import {
  clearWebLibrary, createIndexedDbAccount, createIndexedDbKeyPort, createIndexedDbStorage, createWebClock,
  createWebCodeLicense, createWebLibrary, type AccountPort, type KeyPort, type StoragePort, type WebLibrary,
} from '@gbe/platform'

const MAX_ACCESS_LENGTH = 64

export type DeskProblem = StoreRefusal | 'offline' | 'storage' | 'damaged'

export interface DeskOutcome {
  account: StoreAccount | null
  problem: DeskProblem | null
}

export type ReadingSession = { problem: DeskProblem } | {
  problem: null
  keys: KeyPort<CryptoKey>
  library: WebLibrary
  storage: StoragePort
}

export async function loadCatalog(): Promise<StoreCatalog> {
  const response = await fetch('/store/catalog.json', { credentials: 'omit' })
  if (!response.ok) throw new Error('missing-catalog')
  const catalog = await response.json() as StoreCatalog
  if (catalog.format !== STORE_CATALOG_FORMAT || !Array.isArray(catalog.books) || !Array.isArray(catalog.series)) {
    throw new Error('invalid-catalog')
  }
  return catalog
}

function bookKeys(book: StoreBook) {
  return createIndexedDbKeyPort({ bookId: book.bookId, edition: 'full' })
}

function bookFetch(book: StoreBook) {
  return (path: string | URL | Request, init?: RequestInit) => fetch(`/b/${book.slug}${String(path)}`, init)
}

async function grantAccess(book: StoreBook): Promise<DeskProblem | null> {
  const keys = bookKeys(book)
  const license = createWebCodeLicense({ bookId: book.bookId, keys, fetch: bookFetch(book) })
  if (await license.isUnlocked()) return null
  let code: string
  try {
    const response = await fetch(`/b/${book.slug}/test-access.txt`, { cache: 'no-store', credentials: 'omit' })
    if (!response.ok) return 'offline'
    code = (await response.text()).slice(0, MAX_ACCESS_LENGTH)
  } catch {
    return 'offline'
  }
  const result = await license.unlock(code)
  if (result.unlocked) return null
  return result.error === 'storage-failed' ? 'storage' : 'offline'
}

async function revokeAccess(book: StoreBook): Promise<void> {
  await Promise.allSettled([bookKeys(book).clearEditionKey(), clearWebLibrary(book)])
}

export function createDesk(catalog: StoreCatalog, port: AccountPort = createIndexedDbAccount()) {
  const clock = createWebClock()
  const storage = createIndexedDbStorage()
  const fresh = () => createStoreAccount(catalog.opening, clock.nowMs())

  async function apply(change: (account: StoreAccount) => StoreResult): Promise<DeskOutcome> {
    let outcome: DeskOutcome = { account: null, problem: 'storage' }
    try {
      await port.update(stored => {
        const account = stored === null ? fresh() : readStoreAccount(stored)
        if (account === null) {
          outcome = { account: null, problem: 'damaged' }
          return null
        }
        const result = change(account)
        outcome = { account: result.account, problem: result.refusal }
        return result.refusal === null ? result.account : null
      })
      return outcome
    } catch {
      return { account: null, problem: 'storage' }
    }
  }

  const open = () => apply(account => ({ account, refusal: null }))

  async function buy(offers: readonly StoreOffer[]): Promise<DeskOutcome> {
    const before = await open()
    if (before.account === null) return before
    const trial = buyBooks(before.account, offers, clock.nowMs())
    if (trial.refusal !== null) return { account: before.account, problem: trial.refusal }
    const books = catalog.books.filter(book => offers.some(offer => offer.bookId === book.bookId))
    let problem: DeskProblem | null = books.length === offers.length ? null : 'missing'
    for (const book of books) problem ??= await grantAccess(book).catch(() => 'storage' as const)
    const outcome = problem === null
      ? await apply(account => buyBooks(account, offers, clock.nowMs()))
      : { account: before.account, problem }
    if (outcome.problem !== null) {
      const { account } = await open()
      for (const book of books) {
        if (account !== null && ownedBook(account, book.bookId) === null) await revokeAccess(book)
      }
    }
    return outcome
  }

  async function giveBack(book: StoreBook): Promise<DeskOutcome> {
    const outcome = await apply(account => returnBook(account, book.bookId, clock.nowMs()))
    if (outcome.problem === null) await revokeAccess(book)
    return outcome
  }

  async function reset(): Promise<DeskOutcome> {
    try {
      const account = await port.update(fresh)
      await Promise.all(catalog.books.map(revokeAccess))
      return { account, problem: null }
    } catch {
      return { account: null, problem: 'storage' }
    }
  }

  async function reading(): Promise<Map<string, SaveFile>> {
    const saves = new Map<string, SaveFile>()
    for (const { bookId } of catalog.books) {
      const stored = await storage.loadSave(bookId).catch(() => null)
      const save = stored === null ? null : migrateSave(stored, { defaultLocale: 'ru', expectedBookId: bookId }).save
      if (save) saves.set(bookId, save)
    }
    return saves
  }

  async function startReading(book: StoreBook): Promise<ReadingSession> {
    const { account, problem } = await open()
    if (account === null) return { problem: problem ?? 'storage' }
    if (ownedBook(account, book.bookId) === null) return { problem: 'missing' as const }
    const refused = await grantAccess(book)
    if (refused !== null) return { problem: refused }
    const opened = await apply(current => markBookOpened(current, book.bookId, clock.nowMs()))
    if (opened.problem !== null) return { problem: opened.problem }
    const keys = bookKeys(book)
    const library = createWebLibrary({
      trust: { bookId: book.bookId, publicKey: book.publicKey }, keys, fetch: bookFetch(book),
    })
    return { problem: null, keys, library, storage }
  }

  return {
    open, buy, giveBack, reset, reading, startReading,
    topUp: () => apply(account => topUpAccount(account, catalog.topUp, catalog.limit, clock.nowMs())),
    rename: (name: string) => apply(account => ({ account: { ...account, name: cleanReaderName(name) }, refusal: null })),
    nextPlate: () => apply(account => ({ account: { ...account, plate: account.plate + 1 }, refusal: null })),
  }
}

export type Desk = ReturnType<typeof createDesk>
