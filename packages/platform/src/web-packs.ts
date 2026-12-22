import { DEFAULT_MAX_DECOMPRESSED_BYTES, verifyPackDigest, verifySignedManifest } from '@gbe/crypto'
import type { AssetEntry, Manifest, SignedManifest } from '@gbe/format'
import type { PackPort } from './ports.ts'

const ROOT = '/packs/'
const MANIFEST = ROOT + 'manifest.json'
const BY_DIGEST = ROOT + '.cache/'
const MAX_ENVELOPE_BYTES = 2 * 1024 * 1024
const MAX_FILE_BYTES = 2 * DEFAULT_MAX_DECOMPRESSED_BYTES
const NETWORK_TIMEOUT_MS = 15000
const UPDATE_TIMEOUT_MS = 1500

export interface WebPackCache {
  match(path: string): Promise<Response | undefined>
  put(path: string, response: Response): Promise<void>
  keys?(): Promise<readonly Request[]>
  delete?(request: Request): Promise<boolean>
}

export interface WebPackSource {
  bookId: string
  publicKeys: ReadonlyMap<string, CryptoKey>
  cache: WebPackCache
  fetch: (path: string, init: RequestInit) => Promise<Response>
}

export interface BundledPackSource extends Omit<WebPackSource, 'cache'> {
  channel: 'ios' | 'android'
  license: 'store-paid' | 'store-iap'
  edition: 'full' | 'preview'
}

export type PackSource = WebPackSource | BundledPackSource

export interface WebSnapshot {
  manifest: Manifest
  signed: SignedManifest
  packs: PackPort
  chapterCount: number
  channel: AssetEntry
  keyring: AssetEntry
}

export async function readBytes(response: Response, limit: number): Promise<Uint8Array<ArrayBuffer>> {
  if (response.status !== 200 || response.redirected || !response.body) {
    await response.body?.cancel()
    throw new Error('unavailable')
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let length = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > limit || !value.byteLength) {
        await reader.cancel()
        throw new Error('invalid-size')
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  const bytes = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

function download(source: PackSource, path: string, timeout = NETWORK_TIMEOUT_MS) {
  return source.fetch(path, {
    mode: 'same-origin', cache: 'no-store', credentials: 'omit', redirect: 'error',
    referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(timeout),
  })
}

async function checkedBytes(response: Response, entry: AssetEntry) {
  const bytes = await readBytes(response, entry.size)
  if (!(await verifyPackDigest(bytes, entry)).ok) throw new Error('invalid-digest')
  return bytes
}

async function cachedBytes(cache: WebPackCache, entry: AssetEntry) {
  const cached = await cache.match(BY_DIGEST + entry.sha256)
  if (!cached) return null
  return checkedBytes(cached, entry).catch(() => null)
}

function basePath(source: PackSource) {
  return 'channel' in source && source.edition === 'preview' ? '/preview/' : ROOT
}

export async function readWebFile(source: PackSource, entry: AssetEntry) {
  if ('channel' in source) return checkedBytes(await download(source, basePath(source) + entry.file), entry)
  const cached = await cachedBytes(source.cache, entry)
  if (cached) return cached
  const response = await download(source, ROOT + entry.file)
  const bytes = await checkedBytes(response, entry)
  await source.cache.put(BY_DIGEST + entry.sha256, new Response(bytes))
  return bytes
}

function snapshot(source: PackSource, manifest: Manifest, signed: SignedManifest): WebSnapshot {
  const { packs, assets, minRuntime } = manifest
  const channel = assets.find(entry => entry.file === 'channel.json')
  const keyring = assets.find(entry => entry.file === 'keyring.bin')
  if (!/^(?:0\.\d+(?:\.\d+)?|1(?:\.0){0,2})$/.test(minRuntime) || !channel || !keyring ||
      assets.length !== 2 || [...assets, ...packs].some(entry => entry.size > MAX_FILE_BYTES)) {
    throw new Error('incompatible-edition')
  }
  const kind = 'channel' in source && source.edition === 'preview' ? 'preview' : 'chapter'
  let regular = 0
  while (packs[regular]?.kind === kind && packs[regular + 1]?.kind === 'deck') regular += 2
  if (!regular || packs.slice(regular).some(entry => entry.kind !== 'lock')) throw new Error('invalid-order')
  const files = new Map(packs.map(entry => [entry.file, entry]))
  const port: PackPort = {
    async getManifest() { return { ...signed } },
    async hasPack(file) {
      const entry = files.get(file)
      if (!entry) return false
      if ('channel' in source) return readWebFile(source, entry).then(() => true, () => false)
      return !!await cachedBytes(source.cache, entry)
    },
    async getPack(file) {
      const entry = files.get(file)
      if (!entry) throw new Error('unknown-pack')
      return readWebFile(source, entry)
    },
  }
  return { manifest, signed, packs: port, chapterCount: regular / 2, channel, keyring }
}

async function verify(source: PackSource, response: Response, minContentVersion: number) {
  const bytes = await readBytes(response, MAX_ENVELOPE_BYTES)
  const envelope: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  const result = await verifySignedManifest(envelope, source.publicKeys, {
    expectedBookId: source.bookId, minContentVersion,
  })
  if (!result.ok) throw new Error('invalid-manifest')
  return snapshot(source, result.manifest, envelope as SignedManifest)
}

export async function installedSnapshot(source: WebPackSource) {
  const response = await source.cache.match(MANIFEST)
  return response ? verify(source, response, 1) : null
}

export async function fetchSnapshot(source: PackSource, installed: WebSnapshot | null) {
  const timeout = installed ? UPDATE_TIMEOUT_MS : NETWORK_TIMEOUT_MS
  const response = await download(source, basePath(source) + 'manifest.json', timeout)
  return verify(source, response, installed?.manifest.contentVersion ?? 1)
}

async function prune(cache: WebPackCache, current: WebSnapshot, previous: WebSnapshot | null) {
  if (!cache.keys || !cache.delete) return
  const keep = new Set<string>()
  for (const snapshot of [current, previous]) {
    if (!snapshot) continue
    for (const entry of snapshot.manifest.packs) keep.add(BY_DIGEST + entry.sha256)
    for (const entry of snapshot.manifest.assets) keep.add(BY_DIGEST + entry.sha256)
  }
  for (const request of await cache.keys()) {
    const path = new URL(request.url).pathname
    if (path.startsWith(BY_DIGEST) && !keep.has(path)) await cache.delete(request)
  }
}

export async function publishSnapshot(source: WebPackSource, candidate: WebSnapshot, previous: WebSnapshot | null) {
  await source.cache.put(MANIFEST, new Response(JSON.stringify(candidate.signed)))
  await prune(source.cache, candidate, previous).catch(() => undefined)
}
