import { createHash } from 'node:crypto'
import { isEditionKey } from '@gbe/crypto'
import { describe, expect, it, vi } from 'vitest'
import {
  createAudioDownloads, createStoreIapLicense, createStoreKeys, createStorePaidLicense,
  type StoreEntitlement, type StoreKeyVault,
} from '../src/index.ts'

const PRODUCT = 'full-book'
const parts = ['11'.repeat(32), '2f'.repeat(32)] as const
const previewParts = ['33'.repeat(32), '44'.repeat(32)] as const

function vault() {
  const values = new Map<string, string>()
  const port: StoreKeyVault = {
    async read(name) { return values.get(name) ?? null },
    async write(name, value) { values.set(name, value) },
    async remove(name) { values.delete(name) },
  }
  return { values, port }
}

function iap(next: Partial<StoreEntitlement> = {}) {
  const store = vault()
  const answer: StoreEntitlement = { productId: PRODUCT, status: 'owned', verified: true, ...next }
  const ask = vi.fn(async (_id: string) => ({ ...answer }))
  const license = createStoreIapLicense({
    keys: createStoreKeys(store.port, 'book', 'key', 'store-iap', PRODUCT), productId: PRODUCT, parts, previewParts,
    provider: { purchase: ask, restore: ask, current: ask },
  })
  return { ...store, answer, ask, license }
}

describe('store keys', () => {
  it('stores the assembled key under a scoped name and returns it as non-extractable', async () => {
    const { port, values } = vault()
    const keys = createStoreKeys(port, 'book', 'key', 'store-paid')
    expect(await keys.loadEditionKey()).toBeNull()
    await keys.install(parts)
    expect([...values.values()]).toEqual(['3e'.repeat(32)])
    const key = await keys.loadEditionKey()
    expect(isEditionKey(key)).toBe(true)
    expect(key?.extractable).toBe(false)
    expect(await createStoreKeys(port, 'other', 'key', 'store-paid').loadEditionKey()).toBeNull()
    await expect(keys.storeEditionKey(key!)).rejects.toThrow('unbound-store-key')
  })

  it('rejects damaged parts and a damaged vault', async () => {
    const { port, values } = vault()
    const keys = createStoreKeys(port, 'book', 'key', 'store-paid')
    await expect(keys.install(['11', parts[1]])).rejects.toThrow('invalid-key-parts')
    await keys.install(parts)
    for (const name of values.keys()) values.set(name, 'broken')
    await expect(keys.loadEditionKey()).rejects.toThrow('invalid-stored-key')
    expect(() => createStoreKeys(port, 'book', 'key', 'store-iap')).toThrow('invalid-store-scope')
  })
})

describe('paid store license', () => {
  it('opens without input and reports a failing vault', async () => {
    const { port } = vault()
    const license = createStorePaidLicense(createStoreKeys(port, 'book', 'key', 'store-paid'), parts)
    expect(await license.isUnlocked()).toBe(false)
    expect(await license.unlock('code')).toEqual({ unlocked: false, error: 'unsupported-input' })
    expect(await license.unlock()).toEqual({ unlocked: true })
    expect(await license.isUnlocked()).toBe(true)
    const broken = { ...vault().port, async write() { throw new Error('denied') } }
    const failing = createStorePaidLicense(createStoreKeys(broken, 'book', 'key', 'store-paid'), parts)
    expect(await failing.unlock()).toEqual({ unlocked: false, error: 'storage-failed' })
  })
})

describe('in-app purchase license', () => {
  it('unlocks a verified purchase and does not charge twice', async () => {
    const { license, ask } = iap()
    expect(await license.unlock()).toEqual({ unlocked: true })
    expect(await license.unlock()).toEqual({ unlocked: true })
    expect(ask).toHaveBeenCalledTimes(1)
  })

  it.each([
    [{ verified: false }, 'unverified'],
    [{ productId: 'other' }, 'unverified'],
    [{ status: 'pending' }, 'pending'],
    [{ status: 'cancelled' }, 'cancelled'],
    [{ status: 'unowned' }, 'unowned'],
  ] as const)('stays locked for %o', async (state, error) => {
    const { license, values } = iap(state)
    expect(await license.unlock()).toEqual({ unlocked: false, error })
    expect(await license.isUnlocked()).toBe(false)
    expect(values.size).toBe(0)
  })

  it('removes the key after a verified refund, and keeps it while the store is unavailable', async () => {
    const { license, answer, ask, values } = iap()
    await license.unlock()
    ask.mockRejectedValueOnce(new Error('offline'))
    expect(await license.refresh()).toEqual({ unlocked: false, error: 'unavailable' })
    expect(await license.isUnlocked()).toBe(true)
    answer.status = 'revoked'
    expect(await license.refresh()).toEqual({ unlocked: false, error: 'revoked' })
    expect(await license.isUnlocked()).toBe(false)
    expect(values.size).toBe(0)
    answer.status = 'owned'
    expect(await license.restore()).toEqual({ unlocked: true })
  })

  it('refuses a parallel request and opens the preview without a purchase', async () => {
    const { license, ask } = iap()
    expect(isEditionKey(await license.loadPreviewKey())).toBe(true)
    expect(ask).not.toHaveBeenCalled()
    const [first, second] = await Promise.all([license.unlock(), license.restore()])
    expect(first).toEqual({ unlocked: true })
    expect(second).toEqual({ unlocked: false, error: 'busy' })
  })
})

describe('audio downloads', () => {
  const bytes = new TextEncoder().encode('sound')
  const asset = { url: 'https://example.test/a.mp3', size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }

  function downloads(allowed = true, body = bytes) {
    const stored = new Map<string, Uint8Array>()
    const fetch = vi.fn(async () => new Response(body))
    const confirm = vi.fn(() => allowed)
    const port = createAudioDownloads({
      confirm, fetch,
      files: {
        async read(name) { return stored.get(name) ?? null },
        async writeAtomic(name, value) { stored.set(name, value) },
      },
    })
    return { stored, fetch, confirm, port }
  }

  it('asks before loading, stores verified bytes and works offline afterwards', async () => {
    const { port, fetch, confirm } = downloads()
    expect(await port.read(asset)).toBeNull()
    expect(await port.download(asset)).toBe('ready')
    expect(confirm).toHaveBeenCalledWith(bytes.length)
    expect(await port.read(asset)).toEqual(bytes)
    expect(await port.download(asset)).toBe('ready')
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('does not load without consent and does not store other bytes', async () => {
    const refused = downloads(false)
    expect(await refused.port.download(asset)).toBe('cancelled')
    expect(refused.fetch).not.toHaveBeenCalled()
    const swapped = downloads(true, new TextEncoder().encode('noise'))
    expect(await swapped.port.download(asset)).toBe('invalid')
    expect(swapped.stored.size).toBe(0)
  })

  it('accepts only plain HTTPS addresses', async () => {
    const { port, confirm } = downloads()
    for (const url of ['http://example.test/a', 'https://u:p@example.test/a', 'https://example.test/a#b', 'file:///a', 'x']) {
      expect(await port.download({ ...asset, url })).toBe('invalid')
    }
    expect(await port.download({ ...asset, size: 0 })).toBe('invalid')
    expect(confirm).not.toHaveBeenCalled()
  })
})
