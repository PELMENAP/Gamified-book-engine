import type { Page } from 'playwright'
import { abs } from './repo.ts'
import { activateFixture } from './activate-fixture.ts'
import { openBook } from './reading.ts'
import { startServer, stopServer } from './static-server.ts'
import { launchBrowser } from './browser.ts'

const SAVE_TIMEOUT_MS = 5000
const POLL_MS = 100

export interface ReaderStorage {
  indexed: string[]
  cached: string[]
  saves: number
  responses: number
}

export async function collectStorage(): Promise<ReaderStorage> {
  const indexed: string[] = []
  const cached: string[] = []
  let saves = 0
  let responses = 0

  function read<T>(request: IDBRequest<T>): Promise<T> {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
  }

  const seen = new WeakSet<object>()
  async function collect(value: unknown): Promise<void> {
    if (typeof value === 'string') indexed.push(value)
    if (typeof value !== 'object' || value === null || seen.has(value)) return
    seen.add(value)
    if (value instanceof Blob) indexed.push(await value.text())
    else if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) indexed.push(new TextDecoder().decode(value))
    else if (value instanceof Map || value instanceof Set) {
      for (const entry of value) await collect(entry)
    } else {
      for (const [key, child] of Object.entries(value)) {
        indexed.push(key)
        await collect(child)
      }
    }
  }

  for (const info of await indexedDB.databases()) {
    if (info.name === undefined) throw new Error('Missing database name')
    const db = await read(indexedDB.open(info.name))
    try {
      indexed.push(db.name)
      for (const name of db.objectStoreNames) {
        indexed.push(name)
        const store = db.transaction(name).objectStore(name)
        const [keys, values] = await Promise.all([read(store.getAllKeys()), read<unknown[]>(store.getAll())])
        await collect(keys)
        await collect(values)
        if (db.name !== 'gbe-reader' || name !== 'saves') continue
        for (const value of values) {
          if (typeof value !== 'object' || value === null || !('position' in value)) continue
          const pos = value.position
          if (typeof pos === 'object' && pos !== null && 'block' in pos && typeof pos.block === 'string' && pos.block) saves++
        }
      }
    } finally {
      db.close()
    }
  }

  for (const name of await caches.keys()) {
    cached.push(name)
    const cache = await caches.open(name)
    for (const request of await cache.keys()) {
      cached.push(request.url, ...request.headers.values())
    }
    for (const response of await cache.matchAll()) {
      cached.push(response.url, ...response.headers.values(), await response.text())
      responses++
    }
  }
  return { indexed, cached, saves, responses }
}

export async function waitForStorage(page: Page, ready: (storage: ReaderStorage) => boolean): Promise<ReaderStorage> {
  const deadline = Date.now() + SAVE_TIMEOUT_MS
  for (;;) {
    const storage = await page.evaluate(collectStorage)
    if (ready(storage) || Date.now() >= deadline) return storage
    await new Promise((resolve) => setTimeout(resolve, POLL_MS))
  }
}

export async function readFixtureStorage(fragments: readonly string[]): Promise<ReaderStorage> {
  const { server, url } = await startServer(abs('dist/pwa'))
  try {
    const browser = await launchBrowser()
    try {
      const page = await browser.newPage()
      await page.goto(url)
      await activateFixture(page)
      await openBook(page)
      const blocks = page.locator('.gbe-block')
      await blocks.first().waitFor({ state: 'visible' })
      const displayed = await blocks.allTextContents()
      if (!displayed.some((block) => fragments.some((text) => block.includes(text)))) throw new Error('Fixture not rendered')
      await page.getByRole('button', { name: 'К началу' }).click()
      await page.locator('.gbe-card').waitFor({ state: 'visible' })
      return await waitForStorage(page, (storage) => storage.saves > 0)
    } finally {
      await browser.close()
    }
  } finally {
    await stopServer(server)
  }
}
