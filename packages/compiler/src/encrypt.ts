import { lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  createKnowledgeLock, isLockContext, MAX_LOCK_ITERATIONS,
  decodeKeyring, DEFAULT_MAX_DECOMPRESSED_BYTES, deriveCek, deriveChunkIdHash, derivePackFilename, encodeKeyring,
  encryptPack, KEYRING_MAX_ENTRIES, sha256Hex, signManifest, verifyPackDigest, verifySignedManifest, type KeyringEntry,
} from '@gbe/crypto'
import { MANIFEST_FORMAT, type ChannelConfig, type Manifest, type PackEntry } from '@gbe/format'
import { chapterMeta } from './chapter-meta.ts'
import { encodeCompiledChapter } from './ir-codec.ts'
import { compileEncryptedBook } from './pipeline.ts'
import { loadExistingTestKeys, loadOrCreateTestKeys } from './test-keys.ts'

const WEB: ChannelConfig = { channel: 'web', license: 'code', packs: 'downloaded', serviceWorker: true, edition: 'full' }
const CHANNELS: readonly ChannelConfig[] = [
  WEB,
  { channel: 'ios', license: 'store-paid', packs: 'bundled', serviceWorker: false, edition: 'full' },
  { channel: 'android', license: 'store-paid', packs: 'bundled', serviceWorker: false, edition: 'full' },
]
const UTF8 = new TextEncoder()
const MANIFEST = 'manifest.json'
const PUBLIC_KEY = 'signing-public.jwk.json'
const CHANNEL = 'channel.json'
const KEYRING = 'keyring.bin'
const MIN_RUNTIME = '1.0'
const MAX_ENVELOPE_BYTES = 2 * 1024 * 1024
type TestKeys = Awaited<ReturnType<typeof loadExistingTestKeys>>

function channelDirectory(root: string, config: ChannelConfig, create: boolean): string {
  const dist = join(root, 'dist')
  const target = join(dist, config.channel)
  for (const dir of [dist, target]) {
    if (create && !lstatSync(dir, { throwIfNoEntry: false })) mkdirSync(dir)
    if (!lstatSync(dir).isDirectory()) throw new Error('Invalid channel directory')
  }
  return target
}

async function readTrustedBuild(dir: string, config: ChannelConfig, bookId: string, keys: TestKeys) {
  const files = readdirSync(dir, { withFileTypes: true })
  if (!files.length) return null
  const envelope = files.find((item) => item.name === MANIFEST)
  if (!envelope?.isFile() || lstatSync(join(dir, MANIFEST)).size > MAX_ENVELOPE_BYTES) {
    throw new Error('Unmanaged output directory')
  }
  const previous = await verifySignedManifest(
    JSON.parse(readFileSync(join(dir, MANIFEST), 'utf8')),
    new Map([[keys.keyId, keys.publicKey]]),
    { expectedBookId: bookId },
  )
  if (!previous.ok) throw new Error('Invalid previous build')
  const old = previous.manifest.packs.map((entry) => entry.file)
  const allowed = new Set([MANIFEST, PUBLIC_KEY, CHANNEL, KEYRING, ...old])
  for (const file of files) {
    if (file.isDirectory() && file.name === 'v' && config.license === 'code') continue
    if (!file.isFile() || !allowed.has(file.name)) throw new Error('Unmanaged output file')
  }
  return previous.manifest
}

export async function verifyTestWebBuild(root: string, bookId: string, contentVersion: number) {
  const dir = channelDirectory(root, WEB, false)
  const keys = await loadExistingTestKeys(root, bookId, WEB.edition)
  const manifest = await readTrustedBuild(dir, WEB, bookId, keys)
  if (!manifest || manifest.contentVersion !== contentVersion || !manifest.packs.length) {
    throw new Error('Missing matching web build')
  }
  let validChannel = false
  let validKeyring = false
  for (const entry of [...manifest.assets, ...manifest.packs]) {
    const path = join(dir, entry.file)
    const info = lstatSync(path)
    if (!info.isFile() || info.size !== entry.size) throw new Error('Invalid web build file')
    const bytes = readFileSync(path)
    if (!(await verifyPackDigest(bytes, entry)).ok) throw new Error('Wrong file digest')
    if (entry.file === CHANNEL) validChannel = bytes.toString('utf8') === JSON.stringify(WEB)
    if (entry.file === KEYRING) {
      const ring = await decodeKeyring(bytes, keys.ek)
      validKeyring = ring.ok && ring.entries.length === manifest.packs.filter((pack) => pack.kind !== 'lock').length &&
        ring.entries.every((item) => item.contentVersion === contentVersion && !item.isPreview)
    }
  }
  if (!validChannel || !validKeyring) throw new Error('Invalid web build')
  return { dir, master: keys.master, ek: keys.ek }
}

function writeBuild(dir: string, files: Map<string, Uint8Array>, old: string[]): void {
  for (const [file, bytes] of files) {
    const temporary = join(dir, crypto.randomUUID())
    writeFileSync(temporary, bytes, { flag: 'wx' })
    try {
      renameSync(temporary, join(dir, file))
    } catch (error) {
      unlinkSync(temporary)
      throw error
    }
  }
  for (const file of old) {
    const path = join(dir, file)
    if (!files.has(file) && lstatSync(path, { throwIfNoEntry: false })?.isFile()) unlinkSync(path)
  }
}

export async function buildTestChannel(
  root: string, bookDir: string, channel: string, strict: boolean, lockIterations?: number,
): Promise<void> {
  const config = CHANNELS.find((item) => item.channel === channel)
  if (!config) throw new Error('Unknown channel')
  const { book, deck, parts, laws, chapters } = compileEncryptedBook(bookDir, strict)
  if (chapters.length * 2 > KEYRING_MAX_ENTRIES) throw new Error('Too many chapters')
  if (lockIterations !== undefined && (!Number.isInteger(lockIterations) ||
    lockIterations < 1 || lockIterations > MAX_LOCK_ITERATIONS)) throw new Error('Invalid lock iterations')
  const { contentVersion } = book
  for (const { locks } of chapters) {
    for (const { lockId } of locks) {
      if (lockIterations === undefined) throw new Error('Missing lock iterations')
      if (!isLockContext({ bookId: book.id, lockId, contentVersion })) throw new Error('Invalid lock context')
    }
  }
  const keys = await loadOrCreateTestKeys(root, book.id, config.edition)
  const dir = channelDirectory(root, config, true)
  const manifest: Manifest = {
    format: MANIFEST_FORMAT, bookId: book.id, contentVersion, minRuntime: MIN_RUNTIME, packs: [], assets: [],
  }
  const previous = await readTrustedBuild(dir, config, book.id, keys)
  if (previous && previous.contentVersion > contentVersion) throw new Error('Invalid previous build')
  const files = new Map<string, Uint8Array>()
  const entries: KeyringEntry[] = []
  const lockPacks: PackEntry[] = []

  async function addFile(file: string, bytes: Uint8Array) {
    files.set(file, bytes)
    return { file, size: bytes.length, sha256: await sha256Hex(bytes) }
  }

  async function encryptChunk(chunkId: string, source: string, cek: Uint8Array) {
    const plaintext = UTF8.encode(source)
    if (plaintext.length > DEFAULT_MAX_DECOMPRESSED_BYTES) throw new Error('Pack exceeds runtime limit')
    const file = await derivePackFilename(keys.master, chunkId)
    const bytes = await encryptPack(plaintext, { cek, chunkId, contentVersion })
    return addFile(file, bytes)
  }

  async function addPack(kind: 'chapter' | 'deck', chapterId: string, source: string) {
    const chunkId = `${kind}:${chapterId}`
    const cek = await deriveCek(keys.master, book.id, chunkId, contentVersion)
    manifest.packs.push({ ...await encryptChunk(chunkId, source, cek), kind })
    entries.push({ chunkIdHash: await deriveChunkIdHash(chunkId), contentVersion, isPreview: false, key: cek })
  }

  for (const { chapter, locks } of chapters) {
    await addPack('chapter', chapter.chapterId, encodeCompiledChapter(chapter))
    const meta = chapterMeta(chapter, book, parts, deck, laws)
    const references = []
    for (const { lockId, blockId, hint, answers, payload } of locks) {
      const chunkId = `lock:${lockId}`
      const cek = await deriveCek(keys.master, book.id, chunkId, contentVersion)
      try {
        const pack = await encryptChunk(chunkId, encodeCompiledChapter(payload), cek)
        const context = { bookId: book.id, lockId, contentVersion }
        const record = await createKnowledgeLock(context, answers, cek, lockIterations!)
        references.push({ lockId, hint, blockId, file: pack.file, record })
        lockPacks.push({ ...pack, kind: 'lock' })
      } finally {
        cek.fill(0)
      }
    }
    await addPack('deck', chapter.chapterId, JSON.stringify(references.length ? { ...meta, locks: references } : meta))
  }
  manifest.packs.push(...lockPacks)
  manifest.assets.push(await addFile(KEYRING, await encodeKeyring(entries, keys.ek)))
  manifest.assets.push(await addFile(CHANNEL, UTF8.encode(JSON.stringify(config))))
  const signed = await signManifest(manifest, keys.privateKey, keys.keyId)
  const checked = await verifySignedManifest(signed, new Map([[keys.keyId, keys.publicKey]]))
  if (!checked.ok) throw new Error('Invalid signing key pair')
  files.set(PUBLIC_KEY, UTF8.encode(JSON.stringify({ ...keys.publicJwk, kid: keys.keyId })))
  files.set(MANIFEST, UTF8.encode(JSON.stringify(signed)))
  writeBuild(dir, files, previous?.packs.map((pack) => pack.file) ?? [])
}
