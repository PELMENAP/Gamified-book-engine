import { describe, expect, it, vi } from 'vitest'
import {
  deriveChunkIdHash, encodeKeyring, encryptPack, exportSigningPublicKeyJwk, importAesGcmKey,
  KEY_SIZE_BYTES, sha256Hex, signManifest, type KeyringEntry,
} from '@gbe/crypto'
import { MANIFEST_FORMAT, type Manifest } from '@gbe/format'
import { createWebLibrary, type WebChapter, type WebLibraryOptions } from '../src/index.ts'

const encode = (text: string) => new TextEncoder().encode(text)
const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes)
const randomKey = () => crypto.getRandomValues(new Uint8Array(KEY_SIZE_BYTES))
const bookId = 'test'
const kid = 'test-1'
const pointer = '/packs/manifest.json'
const channel = { channel: 'web', license: 'code', edition: 'full', packs: 'downloaded', serviceWorker: true }

async function fixture() {
  const { publicKey, privateKey } = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'],
  )
  const ek = randomKey()
  let key: CryptoKey | null = await importAesGcmKey(ek, ['encrypt', 'decrypt'])
  const stored = new Map<string, Uint8Array<ArrayBuffer>>()
  const remote = new Map<string, Uint8Array<ArrayBuffer>>()
  const cache = {
    async match(path: string) {
      const bytes = stored.get(path)
      return bytes && new Response(bytes)
    },
    async put(path: string, response: Response) {
      stored.set(path, new Uint8Array(await response.arrayBuffer()))
    },
  }
  const fetch = vi.fn(async (path: string, init: RequestInit) => {
    expect(init).toMatchObject({ mode: 'same-origin', cache: 'no-store', credentials: 'omit', redirect: 'error' })
    const bytes = remote.get(path)
    if (!bytes) throw new Error('offline')
    return new Response(bytes)
  })
  const options: WebLibraryOptions = {
    trust: { bookId, publicKey: { ...await exportSigningPublicKeyJwk(publicKey), kid } },
    keys: {
      async loadEditionKey() { return key },
      async storeEditionKey(value) { key = value },
      async clearEditionKey() { key = null },
    },
    cache, fetch,
  }
  const library = () => createWebLibrary(options)

  async function publish(manifest: Manifest) {
    const signed = await signManifest(manifest, privateKey, kid)
    remote.set(pointer, encode(JSON.stringify(signed)))
  }

  async function build(contentVersion: number, settings: { wrongId?: boolean; swapKeys?: boolean; badKey?: boolean } = {}) {
    const entries: KeyringEntry[] = []
    const manifest: Manifest = {
      format: MANIFEST_FORMAT, bookId, contentVersion, minRuntime: '1.0', packs: [], assets: [],
    }
    async function add(file: string, bytes: Uint8Array<ArrayBuffer>) {
      remote.set('/packs/' + file, bytes)
      return { file, size: bytes.byteLength, sha256: await sha256Hex(bytes) }
    }
    for (const chapterId of ['a', 'b']) {
      for (const kind of ['chapter', 'deck'] as const) {
        const chunkId = kind + ':' + chapterId
        const cek = randomKey()
        const payload = kind === 'chapter' ? 'Глава ' + chapterId + ' версии ' + contentVersion
          : JSON.stringify({ bookId, chapterId: settings.wrongId ? 'c' : chapterId, contentVersion })
        const bytes = await encryptPack(encode(payload), { cek, chunkId, contentVersion })
        manifest.packs.push({ ...await add(kind + chapterId + '.bin', bytes), kind })
        entries.push({ chunkIdHash: await deriveChunkIdHash(chunkId), contentVersion, isPreview: false, key: cek })
      }
    }
    const lock = await encryptPack(encode('Закрытый текст'), { cek: randomKey(), chunkId: 'lock:x', contentVersion })
    manifest.packs.push({ ...await add('lock.bin', lock), kind: 'lock' })
    if (settings.swapKeys) entries.reverse()
    if (settings.badKey) entries[0]!.key = randomKey()
    manifest.assets.push(await add('keyring.bin', await encodeKeyring(entries, ek)))
    manifest.assets.push(await add('channel.json', encode(JSON.stringify(channel))))
    await publish(manifest)
    return manifest
  }
  return { cache, fetch, stored, remote, build, publish, library, options }
}

function expectChapter(result: WebChapter, chapterId: string, contentVersion: number) {
  expect(result.chapterCount).toBe(2)
  expect(result.manifest.contentVersion).toBe(contentVersion)
  expect(decode(result.chapter)).toBe('Глава ' + chapterId + ' версии ' + contentVersion)
  expect(JSON.parse(decode(result.meta))).toEqual({ bookId, chapterId, contentVersion })
}

describe('signed offline web library', () => {
  it('stores the signed envelope last, with only digest-addressed ciphertext and channel configuration', async () => {
    const { fetch, stored, remote, build, library } = await fixture()
    const manifest = await build(1)
    const first = await library().openChapter()
    expectChapter(first, 'a', 1)
    expect(Array.from(stored.keys()).at(-1)).toBe(pointer)
    expect(stored.size).toBe(manifest.packs.length + manifest.assets.length + 1)
    for (const entry of [...manifest.packs, ...manifest.assets]) {
      expect(stored.get('/packs/.cache/' + entry.sha256)).toEqual(remote.get('/packs/' + entry.file))
    }
    fetch.mockClear()
    expectChapter(await library().openChapter(1), 'b', 1)
    expect(fetch.mock.calls.map(([path]) => path)).toEqual([pointer])
    const lock = remote.get('/packs/lock.bin')
    remote.clear()
    const offline = await library().openChapter(1)
    expectChapter(offline, 'b', 1)
    expect(await offline.packs.getPack('lock.bin')).toEqual(lock)
    expect(await offline.packs.hasPack('lock.bin')).toBe(true)
    expect(await offline.packs.hasPack('unknown.bin')).toBe(false)
    await expect(offline.packs.getPack('../lock.bin')).rejects.toThrow('unknown-pack')
    expect(JSON.parse((await offline.packs.getManifest()).manifest)).toEqual(manifest)
    await expect(library().openChapter(2)).rejects.toThrow('unknown-chapter')
  })

  it('keeps current and sibling reads bound to their snapshot after updates and rejects signed downgrades', async () => {
    const { fetch, remote, build, library } = await fixture()
    await build(1)
    const lock = remote.get('/packs/lock.bin')
    const old = await library().openChapter()
    old.manifest.packs.length = 0
    await build(2)
    expectChapter(await library().openChapter(1), 'b', 2)
    fetch.mockClear()
    expectChapter(await old.openSibling(1), 'b', 1)
    expect(await old.packs.getPack('lock.bin')).toEqual(lock)
    expect(fetch).not.toHaveBeenCalled()
    await build(1)
    expectChapter(await library().openChapter(), 'a', 2)
    expect(fetch.mock.calls.map(([path]) => path)).toEqual([pointer])
  })

  it('retains the last good edition across incomplete updates, corrupted files and failed commits', async () => {
    const { fetch, cache, remote, stored, build, library } = await fixture()
    await build(1)
    await library().openChapter()
    const original = stored.get(pointer)
    await build(2)
    const missing = remote.get('/packs/lock.bin')!
    remote.delete('/packs/lock.bin')
    expectChapter(await library().openChapter(), 'a', 1)
    expect(stored.get(pointer)).toEqual(original)
    remote.set('/packs/lock.bin', new Uint8Array(missing.length))
    expectChapter(await library().openChapter(), 'a', 1)
    remote.set('/packs/lock.bin', missing)
    fetch.mockClear()
    const put = cache.put
    cache.put = async (path, response) => {
      if (path === pointer) throw new Error('quota')
      return put(path, response)
    }
    expectChapter(await library().openChapter(), 'a', 1)
    expect(fetch.mock.calls.map(([path]) => path)).not.toContain('/packs/chapterb.bin')
    expect(stored.get(pointer)).toEqual(original)
    cache.put = put
    expectChapter(await library().openChapter(), 'a', 2)
    remote.clear()
    expectChapter(await library().openChapter(), 'a', 2)
  })

  it('rejects unauthorized reads before fetching and checks the edition key again for sibling reads', async () => {
    const { fetch, options, build, library } = await fixture()
    await build(1)
    const old = await library().openChapter()
    fetch.mockClear()
    await options.keys.clearEditionKey()
    await expect(library().openChapter()).rejects.toThrow('not-activated')
    await expect(old.openSibling(1)).rejects.toThrow('not-activated')
    expect(fetch).not.toHaveBeenCalled()
  })

  it('rejects forged, oversized, malformed and incompatible signed inputs before accessing files', async () => {
    const { fetch, stored, remote, build, publish, library } = await fixture()
    const manifest = await build(1)
    const forged = decode(remote.get(pointer)!).replace('chaptera.bin', 'replaced.bin')
    for (const input of [encode(forged), encode('{'), new Uint8Array(2 * 1024 * 1024 + 1)]) {
      remote.set(pointer, input)
      await expect(library().openChapter()).rejects.toThrow()
    }
    for (const patch of [
      { bookId: 'other' }, { minRuntime: '1.1' }, { minRuntime: 'garbage' },
      { packs: [...manifest.packs].reverse() }, { assets: [] },
    ]) {
      await publish({ ...manifest, ...patch })
      await expect(library().openChapter()).rejects.toThrow()
    }
    expect(fetch.mock.calls.every(([path]) => path === pointer)).toBe(true)
    expect(stored.size).toBe(0)
  })

  it('rejects invalid ciphertext, keyring binding and identity before publishing', async () => {
    const { stored, remote, build, library } = await fixture()
    for (const settings of [{ swapKeys: true }, { wrongId: true }, { badKey: true }]) {
      await build(1, settings)
      await expect(library().openChapter()).rejects.toThrow()
      expect(stored.has(pointer)).toBe(false)
    }
    await build(1)
    remote.set('/packs/keyring.bin', new Uint8Array(1))
    await expect(library().openChapter()).rejects.toThrow('invalid-digest')
    await build(1)
    const file = '/packs/chaptera.bin'
    remote.set(file, new Uint8Array(remote.get(file)!.length + 1))
    await expect(library().openChapter()).rejects.toThrow('invalid-size')
    expect(stored.has(pointer)).toBe(false)
  })

  it('reverifies signed manifests and digests on offline reads, repairing only authenticated files online', async () => {
    const { stored, remote, build, library } = await fixture()
    const manifest = await build(1)
    await library().openChapter()
    const key = '/packs/.cache/' + manifest.packs[0]!.sha256
    stored.get(key)!.fill(0)
    const online = new Map(remote)
    remote.clear()
    await expect(library().openChapter()).rejects.toThrow()
    for (const [path, bytes] of online) remote.set(path, bytes)
    expectChapter(await library().openChapter(), 'a', 1)
    expect(stored.get(key)).toEqual(remote.get('/packs/chaptera.bin'))
    remote.clear()
    stored.set(pointer, encode(decode(stored.get(pointer)!).replace('chaptera.bin', 'replaced.bin')))
    await expect(library().openChapter()).rejects.toThrow('invalid-manifest')
  })
})
