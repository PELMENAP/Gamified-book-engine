import type { SaveFile } from '@gbe/format'
import { shouldPromptSaveExport } from './save-file.ts'
import type { PersistenceResult, StorageEstimateInfo, StoragePort } from './ports.ts'

export interface StorageNavigatorLike {
  storage?: {
    persist?: () => Promise<boolean>
    estimate?: () => Promise<{ usage?: number; quota?: number }>
  }
}

export interface IndexedDbStorageOptions {
  dbName?: string
  indexedDB?: IDBFactory
  navigator?: StorageNavigatorLike
}

const DEFAULT_DB_NAME = 'gbe-reader'
const STORE_NAME = 'saves'
const DB_VERSION = 1

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'))
  })
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'))
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'))
  })
}

function openDatabase(factory: IDBFactory, dbName: string): Promise<IDBDatabase> {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(dbName, DB_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'bookId' })
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('failed to open IndexedDB'))
    request.onblocked = () => reject(new Error('IndexedDB open blocked'))
  })
}

export function createIndexedDbStorage(options: IndexedDbStorageOptions = {}): StoragePort {
  const dbName = options.dbName ?? DEFAULT_DB_NAME
  let dbPromise: Promise<IDBDatabase> | null = null
  let writeQueue: Promise<void> = Promise.resolve()

  const getDb = (): Promise<IDBDatabase> => {
    if (dbPromise !== null) return dbPromise
    const factory = options.indexedDB ?? (typeof globalThis.indexedDB !== 'undefined' ? globalThis.indexedDB : undefined)
    if (factory === undefined) {
      return Promise.reject(new Error('IndexedDB is unavailable'))
    }
    dbPromise = openDatabase(factory, dbName)
    return dbPromise
  }

  const enqueueWrite = <T>(work: () => Promise<T>): Promise<T> => {
    const run = writeQueue.then(work, work)
    writeQueue = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  const getNavigator = (): StorageNavigatorLike | undefined => {
    if (options.navigator !== undefined) return options.navigator
    if (typeof navigator !== 'undefined') return navigator as StorageNavigatorLike
    return undefined
  }

  return {
    async loadSave(bookId: string): Promise<SaveFile | null> {
      const db = await getDb()
      const tx = db.transaction(STORE_NAME, 'readonly')
      const store = tx.objectStore(STORE_NAME)
      const value = await requestToPromise<unknown>(store.get(bookId))
      await transactionDone(tx)
      return value === undefined ? null : (value as SaveFile)
    },

    writeSave(save: SaveFile): Promise<void> {
      return enqueueWrite(async () => {
        const db = await getDb()
        const tx = db.transaction(STORE_NAME, 'readwrite')
        const store = tx.objectStore(STORE_NAME)
        store.put(save)
        await transactionDone(tx)
      })
    },

    deleteSave(bookId: string): Promise<void> {
      return enqueueWrite(async () => {
        const db = await getDb()
        const tx = db.transaction(STORE_NAME, 'readwrite')
        const store = tx.objectStore(STORE_NAME)
        store.delete(bookId)
        await transactionDone(tx)
      })
    },

    deleteLog(bookId: string): Promise<void> {
      return enqueueWrite(async () => {
        const db = await getDb()
        const tx = db.transaction(STORE_NAME, 'readwrite')
        const store = tx.objectStore(STORE_NAME)
        const existing = await requestToPromise<unknown>(store.get(bookId))
        if (existing !== undefined && existing !== null && typeof existing === 'object') {
          const current = existing as SaveFile
          const cleared: SaveFile = {
            ...current,
            chapters: [],
            highlights: [],
            lastOpenedAt: 0,
          }
          store.put(cleared)
        }
        await transactionDone(tx)
      })
    },

    exportReminderDue(bookId, lastOpenedAt, now) {
      if (lastOpenedAt <= 0) return false
      try {
        const stored = localStorage.getItem('gbe.export.' + bookId)
        const time = Number(stored)
        return shouldPromptSaveExport(
          stored && Number.isSafeInteger(time) && time > 0 && time <= now ? time : null, now,
        )
      } catch {
        return true
      }
    },

    deferExportReminder(bookId, now) {
      try {
        localStorage.setItem('gbe.export.' + bookId, String(now))
      } catch {
        return
      }
    },

    async requestPersistence(): Promise<PersistenceResult> {
      const persist = getNavigator()?.storage?.persist
      if (typeof persist !== 'function') return { persisted: false, supported: false }
      try {
        const persisted = await persist.call(getNavigator()?.storage)
        return { persisted: Boolean(persisted), supported: true }
      } catch {
        return { persisted: false, supported: true }
      }
    },

    async estimate(): Promise<StorageEstimateInfo | null> {
      const est = getNavigator()?.storage?.estimate
      if (typeof est !== 'function') return null
      try {
        const result = await est.call(getNavigator()?.storage)
        return {
          usage: typeof result.usage === 'number' ? result.usage : null,
          quota: typeof result.quota === 'number' ? result.quota : null,
        }
      } catch {
        return null
      }
    },
  }
}
