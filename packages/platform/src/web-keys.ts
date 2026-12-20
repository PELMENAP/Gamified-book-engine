import { isEditionKey } from '@gbe/crypto'
import type { ChannelConfig } from '@gbe/format'
import type { KeyPort } from './ports.ts'

export interface IndexedDbKeyPortOptions {
  bookId: string
  edition: ChannelConfig['edition']
  indexedDB?: IDBFactory
}

const DB_NAME = 'gbe-edition-keys'
const STORE_NAME = 'keys'
const DB_VERSION = 1

function openDatabase(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(DB_NAME, DB_VERSION)
    let blocked = false
    request.onupgradeneeded = () => request.result.createObjectStore(STORE_NAME)
    request.onerror = () => reject(new Error('storage-failed'))
    request.onblocked = () => {
      blocked = true
      reject(new Error('storage-failed'))
    }
    request.onsuccess = () => {
      if (blocked) request.result.close()
      else resolve(request.result)
    }
  })
}

export function createIndexedDbKeyPort(options: IndexedDbKeyPortOptions): KeyPort<CryptoKey> {
  const { bookId, edition } = options
  if (!bookId.trim() || (edition !== 'full' && edition !== 'preview')) throw new Error('invalid-edition')
  const scope = [bookId, edition]

  async function transact<T>(mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    try {
      const db = await openDatabase(options.indexedDB ?? globalThis.indexedDB)
      try {
        const tx = db.transaction(STORE_NAME, mode)
        const request = operation(tx.objectStore(STORE_NAME))
        return await new Promise<T>((resolve, reject) => {
          tx.oncomplete = () => resolve(request.result)
          tx.onabort = () => reject(new Error('storage-failed'))
        })
      } finally {
        db.close()
      }
    } catch {
      throw new Error('storage-failed')
    }
  }

  return {
    async loadEditionKey() {
      const value = await transact<unknown>('readonly', (store) => store.get(scope))
      return isEditionKey(value) ? value : null
    },
    async storeEditionKey(key) {
      if (!isEditionKey(key)) throw new Error('invalid-edition-key')
      await transact('readwrite', (store) => store.put(key, scope))
    },
    async clearEditionKey() {
      await transact('readwrite', (store) => store.delete(scope))
    },
  }
}
