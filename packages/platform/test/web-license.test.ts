import { createServer } from 'node:http'
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb'
import { describe, expect, it, vi } from 'vitest'
import {
  ACTIVATION_FILE_BYTES,
  KEY_SIZE_BYTES,
  activationFilename,
  constantTimeEqual,
  decodeKeyringWithKey,
  deriveChunkIdHash,
  encodeKeyring,
  generateActivationCode,
  importAesGcmKey,
  isEditionKey,
  wrapActivationKey,
} from '@gbe/crypto'
import { createIndexedDbKeyPort, createWebCodeLicense } from '../src/index.ts'
import type { WebCodeLicenseOptions } from '../src/index.ts'

const bookId = 'test-book'

function keyPort(indexedDB = new IDBFactory()) {
  return createIndexedDbKeyPort({ bookId, edition: 'full', indexedDB })
}

function randomKey() {
  return crypto.getRandomValues(new Uint8Array(KEY_SIZE_BYTES))
}

describe('IndexedDB edition keys', () => {
  it('isolates editions and books, survives reopening and clears just the selected key', async () => {
    const indexedDB = new IDBFactory()
    const full = keyPort(indexedDB)
    const preview = createIndexedDbKeyPort({ bookId, edition: 'preview', indexedDB })
    const other = createIndexedDbKeyPort({ bookId: 'other', edition: 'full', indexedDB })
    const key = await importAesGcmKey(randomKey(), ['encrypt', 'decrypt'])
    await full.storeEditionKey(key)
    expect(await preview.loadEditionKey()).toBeNull()
    expect(await other.loadEditionKey()).toBeNull()
    expect(isEditionKey(await keyPort(indexedDB).loadEditionKey())).toBe(true)
    await preview.storeEditionKey(key)
    await full.clearEditionKey()
    expect(await full.loadEditionKey()).toBeNull()
    expect(isEditionKey(await preview.loadEditionKey())).toBe(true)
  })

  it('rejects extractable keys, other algorithms, lengths and usages, and forged key objects', async () => {
    const keys = keyPort()
    const both: KeyUsage[] = ['encrypt', 'decrypt']
    const invalid = [
      await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, both),
      await crypto.subtle.generateKey({ name: 'AES-CBC', length: 256 }, false, both),
      await crypto.subtle.generateKey({ name: 'AES-GCM', length: 128 }, false, both),
      await importAesGcmKey(randomKey(), ['decrypt']),
      await importAesGcmKey(randomKey(), [...both, 'wrapKey']),
      { type: 'secret', extractable: false, algorithm: { name: 'AES-GCM', length: 256 }, usages: both } as CryptoKey,
    ]
    for (const key of invalid) await expect(keys.storeEditionKey(key)).rejects.toThrow('invalid-edition-key')
    expect(await keys.loadEditionKey()).toBeNull()
  })

  it('waits for the write transaction after a successful put request', async () => {
    const keys = keyPort()
    const key = await importAesGcmKey(randomKey(), ['encrypt', 'decrypt'])
    const put = IDBObjectStore.prototype.put
    const spy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(function (this: IDBObjectStore, ...args) {
      const request = put.apply(this, args)
      request.onsuccess = () => this.transaction.abort()
      return request
    })
    try {
      await expect(keys.storeEditionKey(key)).rejects.toThrow('storage-failed')
      expect(await keys.loadEditionKey()).toBeNull()
    } finally {
      spy.mockRestore()
    }
  })
})

describe('web code activation', () => {
  it('uses a static GET, keeps a usable key offline and blocks new activations after removal', async () => {
    const code = generateActivationCode()
    const ek = randomKey()
    const cek = randomKey()
    const ring = await encodeKeyring([{
      chunkIdHash: await deriveChunkIdHash('chapter'), contentVersion: 1, isPreview: false, key: cek,
    }], ek)
    const path = `/v/${await activationFilename(code)}`
    const files = new Map([[path, await wrapActivationKey(code, bookId, ek)]])
    let requests = 0
    const server = createServer((request, response) => {
      requests++
      const file = request.method === 'GET' ? files.get(request.url ?? '') : undefined
      response.writeHead(file ? 200 : 404, { 'Content-Type': 'application/octet-stream' })
      response.end(file)
    })
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    const indexedDB = new IDBFactory()
    try {
      const address = server.address()
      if (!address || typeof address === 'string') throw new Error('Missing local server address')
      const origin = `http://127.0.0.1:${address.port}`
      const get = vi.fn((url: string, init: RequestInit) => fetch(new URL(url, origin), init))
      const license = createWebCodeLicense({ bookId, keys: keyPort(indexedDB), fetch: get })
      expect(license.kind).toBe('code')
      expect(await license.isUnlocked()).toBe(false)
      expect(await license.unlock(code.toLowerCase().replaceAll('-', ' '))).toEqual({ unlocked: true })
      expect(await license.isUnlocked()).toBe(true)
      expect(get).toHaveBeenCalledWith(path, {
        mode: 'same-origin', cache: 'no-store', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
      })
      files.delete(path)
      const fresh = createWebCodeLicense({ bookId, keys: keyPort(), fetch: get })
      expect(await fresh.unlock(code)).toEqual({ unlocked: false, error: 'unavailable' })
      expect(await fresh.isUnlocked()).toBe(false)
      expect(requests).toBe(2)
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }

    const offline = vi.fn(async () => { throw new Error('Offline') })
    const keys = keyPort(indexedDB)
    const reloaded = createWebCodeLicense({ bookId, keys, fetch: offline })
    expect(await reloaded.isUnlocked()).toBe(true)
    expect(await reloaded.unlock()).toEqual({ unlocked: true })
    expect(await reloaded.unlock(code)).toEqual({ unlocked: true })
    expect(offline).not.toHaveBeenCalled()
    const key = await keys.loadEditionKey()
    if (!isEditionKey(key)) throw new Error('Missing stored key')
    await expect(crypto.subtle.exportKey('raw', key)).rejects.toThrow()
    const result = await decodeKeyringWithKey(ring, key)
    if (!result.ok || !result.entries[0]) throw new Error('Cannot open keyring')
    expect(constantTimeEqual(result.entries[0].key, cek)).toBe(true)
  })

  it('rejects malformed or oversized input without a network request', async () => {
    const fetch = vi.fn(async () => new Response())
    const license = createWebCodeLicense({ bookId, keys: keyPort(), fetch })
    for (const input of [undefined, '', 'not-a-code', 'a'.repeat(65), generateActivationCode() + '/']) {
      expect(await license.unlock(input)).toEqual({ unlocked: false, error: 'invalid-code' })
    }
    expect(fetch).not.toHaveBeenCalled()
  })

  it('rejects modified, truncated, oversized and misbound files without storing an EK', async () => {
    const code = generateActivationCode()
    const bytes = await wrapActivationKey(code, bookId, randomKey())
    const modified = bytes.slice()
    modified[modified.length - 1] = (modified.at(-1) ?? 0) ^ 1
    const cancel = vi.fn()
    const oversized = new ReadableStream({
      start(controller) {
        controller.enqueue(bytes)
        controller.enqueue(Uint8Array.of(1))
      },
      cancel,
    })
    const keys = keyPort()
    for (const response of [
      new Response(modified),
      new Response(bytes.slice(1)),
      new Response(oversized),
      new Response(bytes, { headers: { 'Content-Length': String(ACTIVATION_FILE_BYTES + 1) } }),
      new Response(await wrapActivationKey(code, 'another-book', randomKey())),
      new Response(await wrapActivationKey(generateActivationCode(), bookId, randomKey())),
    ]) {
      const license = createWebCodeLicense({ bookId, keys, fetch: async () => response })
      expect(await license.unlock(code)).toEqual({ unlocked: false, error: 'invalid-file' })
      expect(await keys.loadEditionKey()).toBeNull()
    }
    expect(cancel).toHaveBeenCalledOnce()
  })

  it('rejects redirects, partial responses and network errors without returning sensitive details', async () => {
    const code = generateActivationCode()
    const bytes = await wrapActivationKey(code, bookId, randomKey())
    const fetchers: NonNullable<WebCodeLicenseOptions['fetch']>[] = [
      async () => new Response(bytes, { status: 302 }),
      async () => new Response(bytes, { status: 206 }),
      async () => Object.defineProperty(new Response(bytes), 'redirected', { value: true }),
      async () => { throw new Error(code) },
    ]
    for (const fetch of fetchers) {
      const license = createWebCodeLicense({ bookId, keys: keyPort(), fetch })
      expect(await license.unlock(code)).toEqual({ unlocked: false, error: 'unavailable' })
      expect(await license.isUnlocked()).toBe(false)
    }
  })

  it('fails closed on unavailable storage and failed commits', async () => {
    const code = generateActivationCode()
    const bytes = await wrapActivationKey(code, bookId, randomKey())
    const fetch = vi.fn(async () => new Response(bytes))
    const fail = async () => { throw new Error(code) }
    const broken = createWebCodeLicense({ bookId, keys: { ...keyPort(), loadEditionKey: fail }, fetch })
    expect(await broken.isUnlocked()).toBe(false)
    expect(await broken.unlock(code)).toEqual({ unlocked: false, error: 'storage-failed' })
    expect(fetch).not.toHaveBeenCalled()
    const readOnly = createWebCodeLicense({ bookId, keys: { ...keyPort(), storeEditionKey: fail }, fetch })
    expect(await readOnly.unlock(code)).toEqual({ unlocked: false, error: 'storage-failed' })
    expect(await readOnly.isUnlocked()).toBe(false)
  })
})
