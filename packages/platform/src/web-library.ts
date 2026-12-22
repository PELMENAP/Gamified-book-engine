import {
  constantTimeEqual, decodeKeyringWithKey, decodePackHeader, decryptPack, deriveChunkIdHash,
  importSigningPublicKeyJwk, isEditionKey, PACK_ALG_AES256GCM_DEFLATE_RAW, type KeyringEntry,
} from '@gbe/crypto'
import { decodeReaderCardHints, type Manifest, type ReaderCardCost } from '@gbe/format'
import type { KeyPort, PackPort } from './ports.ts'
import {
  fetchSnapshot, installedSnapshot, publishSnapshot, readWebFile,
  type BundledPackSource, type PackSource, type WebPackCache, type WebPackSource, type WebSnapshot,
} from './web-packs.ts'

export interface WebTrust {
  bookId: string
  publicKey: JsonWebKey & { kid: string }
}

export interface WebLibraryOptions {
  trust: WebTrust
  keys: KeyPort<CryptoKey>
  fetch?: WebPackSource['fetch']
  cache?: WebPackCache
  onInstallProgress?(verified: number, total: number): void
}

export interface WebChapter {
  chapter: Uint8Array<ArrayBuffer>
  meta: Uint8Array<ArrayBuffer>
  cardPreviews?: ReadonlyMap<string, string>
  cardCosts?: ReadonlyMap<string, ReaderCardCost>
  manifest: Manifest
  packs: PackPort
  chapterCount: number
  openSibling(index: number): Promise<WebChapter>
  refresh(): Promise<WebChapter | null>
}

export interface WebLibrary {
  openChapter(index?: number): Promise<WebChapter>
}

const decoder = new TextDecoder('utf-8', { fatal: true })

interface LibrarySource extends WebPackSource {
  name: string
  keys: KeyPort<CryptoKey>
  onInstallProgress: WebLibraryOptions['onInstallProgress']
}

export interface BundledSource extends BundledPackSource {
  keys: KeyPort<CryptoKey>
}

async function editionKey(keys: KeyPort<CryptoKey>) {
  const key = await keys.loadEditionKey()
  if (!isEditionKey(key)) throw new Error('not-activated')
  return key
}

async function checkChannel(source: PackSource, snapshot: WebSnapshot) {
  const bytes = await readWebFile(source, snapshot.channel)
  const channel: unknown = JSON.parse(decoder.decode(bytes))
  const bundled = 'channel' in source
  if (!channel || typeof channel !== 'object' ||
      !('channel' in channel) || channel.channel !== (bundled ? source.channel : 'web') ||
      !('license' in channel) || channel.license !== (bundled ? source.license : 'code') ||
      !('packs' in channel) || channel.packs !== (bundled ? 'bundled' : 'downloaded') ||
      !('edition' in channel) || channel.edition !== (bundled ? source.edition : 'full') ||
      !('serviceWorker' in channel) || channel.serviceWorker !== !bundled) throw new Error('invalid-channel')
}

async function readPack(snapshot: WebSnapshot, index: number, entry: KeyringEntry | undefined, verified?: () => void) {
  const file = snapshot.manifest.packs[index]
  if (!file) throw new Error('unknown-pack')
  const bytes = await snapshot.packs.getPack(file.file)
  const decoded = decodePackHeader(bytes)
  if (!decoded.ok || decoded.header.contentVersion !== snapshot.manifest.contentVersion ||
      decoded.header.alg !== PACK_ALG_AES256GCM_DEFLATE_RAW ||
      (entry && !constantTimeEqual(decoded.header.chunkIdHash, entry.chunkIdHash))) {
    throw new Error('invalid-pack')
  }
  verified?.()
  return bytes
}

async function cacheRemaining(snapshot: WebSnapshot, entries: KeyringEntry[], start: number, verified?: () => void) {
  const total = snapshot.manifest.packs.length
  let next = 0
  let stopped = false
  async function worker() {
    while (!stopped && next < total) {
      const index = next++
      if (index === start || index === start + 1) continue
      try {
        await readPack(snapshot, index, entries[index], verified)
      } catch (error) {
        stopped = true
        throw error
      }
    }
  }
  const results = await Promise.allSettled([worker(), worker()])
  for (const result of results) if (result.status === 'rejected') throw result.reason
}

async function readPair(
  snapshot: WebSnapshot, entries: KeyringEntry[], start: number, preview: boolean, verified?: () => void,
) {
  const chapterEntry = entries[start]
  const deckEntry = entries[start + 1]
  if (!chapterEntry || !deckEntry) throw new Error('missing-key')
  const [chapterBytes, deckBytes] = await Promise.all([
    readPack(snapshot, start, chapterEntry, verified), readPack(snapshot, start + 1, deckEntry, verified),
  ])
  const [chapter, deck] = await Promise.all([
    decryptPack(chapterBytes, { cek: chapterEntry.key }), decryptPack(deckBytes, { cek: deckEntry.key }),
  ])
  if (!chapter.ok || !deck.ok) throw new Error('invalid-pair')
  const meta: unknown = JSON.parse(decoder.decode(deck.plaintext))
  const scope = preview ? 'preview:' : ''
  if (!meta || typeof meta !== 'object' ||
      !('bookId' in meta) || meta.bookId !== snapshot.manifest.bookId ||
      !('contentVersion' in meta) || meta.contentVersion !== snapshot.manifest.contentVersion ||
      !('chapterId' in meta) || typeof meta.chapterId !== 'string' || !meta.chapterId ||
      (preview && ('portrait' in meta || !('chapterOrder' in meta) || !Array.isArray(meta.chapterOrder) ||
        meta.chapterOrder.length !== snapshot.chapterCount || meta.chapterOrder[start / 2] !== meta.chapterId)) ||
      !constantTimeEqual(chapter.header.chunkIdHash, await deriveChunkIdHash(`${scope}chapter:${meta.chapterId}`)) ||
      !constantTimeEqual(deck.header.chunkIdHash, await deriveChunkIdHash(`${scope}deck:${meta.chapterId}`))) {
    throw new Error('invalid-identity')
  }
  return { chapter: chapter.plaintext, meta: deck.plaintext, ...decodeReaderCardHints(meta) }
}

async function reportProgress(listener: (verified: number, total: number) => void, verified: number, total: number) {
  try {
    await listener(verified, total)
  } catch {
    return
  }
}

async function openPair(
  source: LibrarySource | BundledSource, snapshot: WebSnapshot, ek: CryptoKey, index: number, installing: boolean, reuse = false,
) {
  if (!Number.isSafeInteger(index) || index < 0 || index >= snapshot.chapterCount) throw new RangeError('unknown-chapter')
  await checkChannel(source, snapshot)
  const ring = await decodeKeyringWithKey(await readWebFile(source, snapshot.keyring), ek)
  if (!ring.ok) throw new Error('invalid-keyring')
  const preview = 'channel' in source && source.edition === 'preview'
  let listener = installing && 'onInstallProgress' in source ? source.onInstallProgress : undefined
  try {
    if (ring.entries.length !== snapshot.chapterCount * 2 || ring.entries.some(entry =>
      entry.contentVersion !== snapshot.manifest.contentVersion || entry.isPreview !== preview)) throw new Error('invalid-keyring')
    if (reuse) return null
    const total = snapshot.manifest.packs.length
    let completed = 0
    const verified = listener ? () => {
      if (listener) void reportProgress(listener, ++completed, total)
    } : undefined
    if (listener) void reportProgress(listener, 0, total)
    if (installing) await cacheRemaining(snapshot, ring.entries, index * 2, verified)
    const pair = await readPair(snapshot, ring.entries, index * 2, preview, verified)
    return { ...pair, ...chapterAccess(source, snapshot, index) }
  } finally {
    listener = undefined
    for (const entry of ring.entries) entry.key.fill(0)
  }
}

function chapterAccess(source: LibrarySource | BundledSource, snapshot: WebSnapshot, index: number): Pick<WebChapter,
  'manifest' | 'packs' | 'chapterCount' | 'openSibling' | 'refresh'> {
  return {
    manifest: structuredClone(snapshot.manifest),
    packs: snapshot.packs,
    chapterCount: snapshot.chapterCount,
    async openSibling(sibling) {
      const chapter = await openPair(source, snapshot, await editionKey(source.keys), sibling, false)
      if (!chapter) throw new Error('missing-chapter')
      return chapter
    },
    refresh: () => 'channel' in source
      ? openBundledChapter(source, index, snapshot)
      : withWriter(source.name, () => open(source, index, snapshot)),
  }
}

export async function openBundledChapter(source: BundledSource, index: number, cached?: WebSnapshot) {
  const key = await editionKey(source.keys)
  const snapshot = await fetchSnapshot(source, cached ?? null)
  const reuse = cached?.signed.manifest === snapshot.signed.manifest
  return openPair(source, snapshot, key, index, false, reuse)
}

async function open(source: LibrarySource, index: number, cached?: WebSnapshot): Promise<WebChapter | null> {
  const key = await editionKey(source.keys)
  const installed = await installedSnapshot(source)
  if (cached && installed && installed.manifest.contentVersion < cached.manifest.contentVersion) {
    throw new Error('downgrade')
  }
  if (!installed || globalThis.navigator?.onLine !== false) {
    try {
      const candidate = await fetchSnapshot(source, installed)
      if (!installed || candidate.manifest.contentVersion > installed.manifest.contentVersion) {
        if (cached && candidate.manifest.contentVersion < cached.manifest.contentVersion) throw new Error('downgrade')
        const chapter = await openPair(source, candidate, key, index, true)
        await publishSnapshot(source, candidate, installed)
        return chapter
      }
    } catch (error) {
      if (!installed) throw error
    }
  }
  const reuse = cached?.signed.manifest === installed.signed.manifest
  return openPair(source, installed, key, index, false, reuse)
}

const pending = new Map<string, Promise<void>>()

async function withWriter(name: string, operation: () => Promise<WebChapter | null>) {
  if (globalThis.navigator?.locks) return navigator.locks.request(name, operation)
  const result = (pending.get(name) ?? Promise.resolve()).then(operation)
  const settled = result.then(() => {}, () => {})
  pending.set(name, settled)
  try {
    return await result
  } finally {
    if (pending.get(name) === settled) pending.delete(name)
  }
}

function packCacheName(bookId: string, kid: string): string {
  return 'gbe-packs-' + JSON.stringify([bookId, kid])
}

export async function clearWebLibrary({ bookId, publicKey }: WebTrust): Promise<void> {
  await globalThis.caches.delete(packCacheName(bookId, publicKey.kid))
}

export function createWebLibrary({ trust, keys, cache, fetch, onInstallProgress }: WebLibraryOptions): WebLibrary {
  const { bookId } = trust
  const jwk = { ...trust.publicKey }
  const name = packCacheName(bookId, jwk.kid)
  return {
    async openChapter(index = 0) {
      if (!Number.isSafeInteger(index) || index < 0) throw new RangeError('unknown-chapter')
      const source: LibrarySource = {
        bookId, keys, name, onInstallProgress,
        publicKeys: new Map([[jwk.kid, await importSigningPublicKeyJwk(jwk)]]),
        cache: cache ?? await globalThis.caches.open(name),
        fetch: fetch ?? globalThis.fetch.bind(globalThis),
      }
      const chapter = await withWriter(name, () => open(source, index))
      if (!chapter) throw new Error('missing-chapter')
      return chapter
    },
  }
}
