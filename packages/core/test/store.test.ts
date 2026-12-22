import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { MAX_READER_NAME, MAX_STORE_LEDGER, type StoreAccount, type StoreBook, type StoreSeries } from '@gbe/format'
import {
  accountBalance, buyBooks, cleanReaderName, createStoreAccount, markBookOpened, ownedBook, readStoreAccount, returnBook,
  seriesOffers, topUpAccount,
} from '../src/index.ts'

function makeBook(slug: string, price: number): StoreBook {
  return {
    slug, bookId: `${slug}-id`, title: slug, subtitle: '', annotation: slug, price, cloth: 'moss', binding: 'plate',
    author: '', parts: 1, chapters: 1, cards: 4, publicKey: { kid: 'k' },
  }
}

const BOOKS = [makeBook('one', 240), makeBook('two', 125)]
const SERIES: StoreSeries = { id: 'pair', title: 'pair', note: '', discount: 15, books: ['one', 'two'] }

describe('store account', () => {
  it('keeps the balance in the ledger alone', () => {
    const opened = createStoreAccount(500, 10)
    const { account, refusal } = buyBooks(opened, [{ bookId: 'one-id', price: 240 }], 20)
    expect(refusal).toBeNull()
    expect(accountBalance(account)).toBe(260)
    expect(account.ledger.map(entry => entry.amount)).toEqual([500, -240])
    expect(ownedBook(account, 'one-id')).toEqual({ bookId: 'one-id', paid: 240, boughtAt: 20, openedAt: null })
    expect(accountBalance(opened)).toBe(500)
  })

  it('refuses a second purchase, a repeated offer, an empty basket and a price above the balance', () => {
    const start = createStoreAccount(300, 0)
    const offer = { bookId: 'one-id', price: 240 }
    const { account } = buyBooks(start, [offer], 1)
    expect(buyBooks(account, [offer], 2)).toEqual({ account, refusal: 'owned' })
    expect(buyBooks(start, [offer, offer], 2).refusal).toBe('owned')
    expect(buyBooks(start, [], 2).refusal).toBe('empty')
    expect(buyBooks(start, [{ bookId: 'one-id', price: -5 }], 2).refusal).toBe('empty')
    expect(buyBooks(account, [{ bookId: 'two-id', price: 61 }], 2)).toEqual({ account, refusal: 'funds' })
  })

  it('gives the paid price back only until the book is opened', () => {
    const { account } = buyBooks(createStoreAccount(300, 0), [{ bookId: 'one-id', price: 204 }], 1)
    const returned = returnBook(account, 'one-id', 2).account
    expect(accountBalance(returned)).toBe(300)
    expect(returned.shelf).toEqual([])
    const opened = markBookOpened(account, 'one-id', 3).account
    expect(markBookOpened(opened, 'one-id', 9).account.shelf[0]?.openedAt).toBe(3)
    expect(returnBook(opened, 'one-id', 4)).toEqual({ account: opened, refusal: 'opened' })
    expect(returnBook(returned, 'one-id', 4).refusal).toBe('missing')
    expect(markBookOpened(returned, 'one-id', 4).refusal).toBe('missing')
  })

  it('limits top-ups and the ledger length', () => {
    const start = createStoreAccount(100, 0)
    expect(accountBalance(topUpAccount(start, 200, 300, 1).account)).toBe(300)
    expect(topUpAccount(start, 201, 300, 1).refusal).toBe('limit')
    expect(topUpAccount(start, 0, 300, 1).refusal).toBe('limit')
    const full: StoreAccount = { ...start, ledger: Array.from({ length: MAX_STORE_LEDGER }, () => start.ledger[0]!) }
    expect(topUpAccount(full, 1, Number.MAX_SAFE_INTEGER, 1).refusal).toBe('ledger-full')
    expect(buyBooks(full, [{ bookId: 'one-id', price: 1 }], 1).refusal).toBe('ledger-full')
  })

  it('discounts only the missing books of a series', () => {
    const start = createStoreAccount(500, 0)
    expect(seriesOffers(SERIES, BOOKS, start)).toEqual([{ bookId: 'one-id', price: 204 }, { bookId: 'two-id', price: 106 }])
    const { account } = buyBooks(start, [{ bookId: 'one-id', price: 240 }], 1)
    expect(seriesOffers(SERIES, BOOKS, account)).toEqual([{ bookId: 'two-id', price: 106 }])
  })

  it('cleans the reader name without splitting a character', () => {
    expect(cleanReaderName('  Мира \u0000\n Лис  ')).toBe('Мира Лис')
    expect(Array.from(cleanReaderName('🦊'.repeat(MAX_READER_NAME + 5)))).toHaveLength(MAX_READER_NAME)
  })

  it('reads back what it wrote and rejects damaged records', () => {
    const { account } = buyBooks(createStoreAccount(300, 0), [{ bookId: 'one-id', price: 240 }], 1)
    expect(readStoreAccount(structuredClone(account))).toEqual(account)
    for (const damaged of [
      null, [], { ...account, schemaVersion: 2 }, { ...account, ledger: [] }, { ...account, name: ' Мира' },
      { ...account, plate: -1 }, { ...account, shelf: [...account.shelf, ...account.shelf] },
      { ...account, ledger: [{ kind: 'topup', bookId: null, amount: -1, at: 0 }] },
      { ...account, ledger: [{ kind: 'opening', bookId: null, amount: 1, at: 0 }, { kind: 'purchase', bookId: 'x', amount: -2, at: 1 }] },
    ]) expect(readStoreAccount(damaged)).toBeNull()
  })

  it('never reaches a negative balance and stays readable after any sequence of steps', () => {
    const step = fc.record({ kind: fc.constantFrom('buy', 'return', 'open', 'topup'), book: fc.integer({ min: 0, max: 3 }), amount: fc.nat(400) })
    fc.assert(fc.property(fc.array(step, { maxLength: 40 }), steps => {
      let account = createStoreAccount(300, 0)
      for (const [at, { kind, book, amount }] of steps.entries()) {
        const bookId = `book-${book}`
        account = (kind === 'buy' ? buyBooks(account, [{ bookId, price: amount }], at)
          : kind === 'return' ? returnBook(account, bookId, at)
          : kind === 'open' ? markBookOpened(account, bookId, at)
          : topUpAccount(account, amount, 1000, at)).account
        expect(accountBalance(account)).toBeGreaterThanOrEqual(0)
        expect(new Set(account.shelf.map(item => item.bookId)).size).toBe(account.shelf.length)
      }
      expect(readStoreAccount(structuredClone(account))).toEqual(account)
    }))
  })
})
