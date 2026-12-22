import type { StoreAccount } from '@gbe/format'

export interface AccountPort {
  load(): Promise<unknown>
  update(change: (stored: unknown) => StoreAccount | null): Promise<StoreAccount | null>
}

export interface IndexedDbAccountOptions {
  dbName?: string
  indexedDB?: IDBFactory
}

const DEFAULT_DB_NAME = 'gbe-store'
const STORE_NAME = 'account'
const ACCOUNT_KEY = 'reader'
const DB_VERSION = 1

function openDatabase(factory: IDBFactory, name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(name, DB_VERSION)
    request.onupgradeneeded = () => request.result.createObjectStore(STORE_NAME)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(new Error('storage-failed'))
    request.onblocked = () => reject(new Error('storage-failed'))
  })
}

export function createIndexedDbAccount(options: IndexedDbAccountOptions = {}): AccountPort {
  const run = async <T>(mode: IDBTransactionMode, work: (store: IDBObjectStore, done: (value: T) => void) => void) => {
    const db = await openDatabase(options.indexedDB ?? globalThis.indexedDB, options.dbName ?? DEFAULT_DB_NAME)
    try {
      return await new Promise<T>((resolve, reject) => {
        const transaction = db.transaction(STORE_NAME, mode)
        let result: { value: T } | null = null
        transaction.oncomplete = () => result === null ? reject(new Error('storage-failed')) : resolve(result.value)
        transaction.onabort = () => reject(new Error('storage-failed'))
        work(transaction.objectStore(STORE_NAME), value => { result = { value } })
      })
    } finally {
      db.close()
    }
  }
  return {
    load: () => run<unknown>('readonly', (store, done) => {
      const request = store.get(ACCOUNT_KEY)
      request.onsuccess = () => done(request.result ?? null)
    }),
    update: change => run<StoreAccount | null>('readwrite', (store, done) => {
      const request = store.get(ACCOUNT_KEY)
      request.onsuccess = () => {
        const next = change(request.result ?? null)
        if (next !== null) store.put(next, ACCOUNT_KEY)
        done(next)
      }
    }),
  }
}
