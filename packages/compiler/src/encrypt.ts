import { lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  DEFAULT_MAX_DECOMPRESSED_BYTES, deriveCek, deriveChunkIdHash, derivePackFilename, encodeKeyring, encryptPack,
  KEYRING_MAX_ENTRIES, sha256Hex, signManifest, verifySignedManifest, type KeyringEntry,
} from '@gbe/crypto'
import { MANIFEST_FORMAT, type ChannelConfig, type Manifest } from '@gbe/format'
import { chapterMeta } from './chapter-meta.ts'
import { encodeCompiledChapter } from './ir-codec.ts'
import { compileEncryptedBook } from './pipeline.ts'
import { loadOrCreateTestKeys } from './test-keys.ts'

const CHANNELS: readonly ChannelConfig[] = [
  { channel: 'web', license: 'code', packs: 'downloaded', serviceWorker: true, edition: 'full' },
  { channel: 'ios', license: 'store-paid', packs: 'bundled', serviceWorker: false, edition: 'full' },
  { channel: 'android', license: 'store-paid', packs: 'bundled', serviceWorker: false, edition: 'full' },
]
const UTF8 = new TextEncoder()
const MANIFEST = 'manifest.json'
const PUBLIC_KEY = 'signing-public.jwk.json'
const CHANNEL = 'channel.json'
const KEYRING = 'keyring.bin'
const MIN_RUNTIME = '1.0'
type TestKeys = Awaited<ReturnType<typeof loadOrCreateTestKeys>>

function channelDirectory(root: string, config: ChannelConfig): string {
  const dist = join(root, 'dist')
  const target = join(dist, config.channel)
  for (const dir of [dist, target]) {
    if (!lstatSync(dir, { throwIfNoEntry: false })) mkdirSync(dir)
    if (!lstatSync(dir).isDirectory()) throw new Error('Invalid channel directory')
  }
  return target
}

async function previousPacks(dir: string, config: ChannelConfig, manifest: Manifest, keys: TestKeys) {
  const files = readdirSync(dir, { withFileTypes: true })
  if (!files.length) return []
  const envelope = files.find((item) => item.name === MANIFEST)
  if (!envelope?.isFile()) throw new Error('Unmanaged output directory')
  const previous = await verifySignedManifest(
    JSON.parse(readFileSync(join(dir, MANIFEST), 'utf8')),
    new Map([[keys.keyId, keys.publicKey]]),
    { expectedBookId: manifest.bookId },
  )
  if (!previous.ok || previous.manifest.contentVersion > manifest.contentVersion) throw new Error('Invalid previous build')
  const old = previous.manifest.packs.map((entry) => entry.file)
  const allowed = new Set([MANIFEST, PUBLIC_KEY, CHANNEL, KEYRING, ...old])
  for (const file of files) {
    if (file.isDirectory() && file.name === 'v' && config.license === 'code') continue
    if (!file.isFile() || !allowed.has(file.name)) throw new Error('Unmanaged output file')
  }
  return old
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

export async function buildTestChannel(root: string, bookDir: string, channel: string, strict: boolean): Promise<void> {
  const config = CHANNELS.find((item) => item.channel === channel)
  if (!config) throw new Error('Unknown channel')
  const { book, deck, parts, laws, chapters } = compileEncryptedBook(bookDir, strict)
  if (chapters.length * 2 > KEYRING_MAX_ENTRIES) throw new Error('Too many chapters')
  const keys = await loadOrCreateTestKeys(root, book.id, config.edition)
  const dir = channelDirectory(root, config)
  const { contentVersion } = book
  const manifest: Manifest = {
    format: MANIFEST_FORMAT, bookId: book.id, contentVersion, minRuntime: MIN_RUNTIME, packs: [], assets: [],
  }
  const old = await previousPacks(dir, config, manifest, keys)
  const files = new Map<string, Uint8Array>()
  const entries: KeyringEntry[] = []

  async function addFile(file: string, bytes: Uint8Array) {
    files.set(file, bytes)
    return { file, size: bytes.length, sha256: await sha256Hex(bytes) }
  }

  async function addPack(kind: 'chapter' | 'deck', chapterId: string, source: string) {
    const plaintext = UTF8.encode(source)
    if (plaintext.length > DEFAULT_MAX_DECOMPRESSED_BYTES) throw new Error('Pack exceeds runtime limit')
    const chunkId = `${kind}:${chapterId}`
    const cek = await deriveCek(keys.master, book.id, chunkId, contentVersion)
    const file = await derivePackFilename(keys.master, chunkId)
    const bytes = await encryptPack(plaintext, { cek, chunkId, contentVersion })
    entries.push({ chunkIdHash: await deriveChunkIdHash(chunkId), contentVersion, isPreview: false, key: cek })
    manifest.packs.push({ ...await addFile(file, bytes), kind })
  }

  for (const chapter of chapters) {
    await addPack('chapter', chapter.chapterId, encodeCompiledChapter(chapter))
    await addPack('deck', chapter.chapterId, JSON.stringify(chapterMeta(chapter, book, parts, deck, laws)))
  }
  manifest.assets.push(await addFile(KEYRING, await encodeKeyring(entries, keys.ek)))
  manifest.assets.push(await addFile(CHANNEL, UTF8.encode(JSON.stringify(config))))
  const signed = await signManifest(manifest, keys.privateKey, keys.keyId)
  const checked = await verifySignedManifest(signed, new Map([[keys.keyId, keys.publicKey]]))
  if (!checked.ok) throw new Error('Invalid signing key pair')
  files.set(PUBLIC_KEY, UTF8.encode(JSON.stringify({ ...keys.publicJwk, kid: keys.keyId })))
  files.set(MANIFEST, UTF8.encode(JSON.stringify(signed)))
  writeBuild(dir, files, old)
}
