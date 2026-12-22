import { lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  createKnowledgeLock, isLockContext, MAX_LOCK_ITERATIONS,
  decodeKeyring, DEFAULT_MAX_DECOMPRESSED_BYTES, deriveCek, deriveChunkIdHash, derivePackFilename, encodeKeyring,
  encryptPack, KEYRING_MAX_ENTRIES, sha256Hex, signManifest, verifyPackDigest, verifySignedManifest, type KeyringEntry,
} from '@gbe/crypto'
import {
  MANIFEST_FORMAT, OP_COPIED, OP_MARKED, OP_OPERANDS, OP_SEEN, READER_META_FORMAT,
  type ChannelConfig, type CompiledChapter, type Manifest, type PackEntry,
} from '@gbe/format'
import { chapterMeta } from './chapter-meta.ts'
import { chapterGlossary } from './glossary.ts'
import { encodeCompiledChapter } from './ir-codec.ts'
import { compileEncryptedBook } from './pipeline.ts'
import { serializeTranslations } from './translations.ts'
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
  const compiled = compileEncryptedBook(bookDir, strict)
  validateInputs(compiled, lockIterations)
  const { book } = compiled
  const keys = await loadOrCreateTestKeys(root, book.id, config.edition)
  try {
    const dir = channelDirectory(root, config, true)
    const previous = await readTrustedBuild(dir, config, book.id, keys)
    if (previous && previous.contentVersion > book.contentVersion) throw new Error('Invalid previous build')
    const files = await signedFiles(compiled, config, keys, keys.ek, lockIterations)
    writeBuild(dir, files, previous?.packs.map((pack) => pack.file) ?? [])
  } finally {
    keys.master.fill(0)
    keys.ek.fill(0)
  }
}

type CompiledBook = ReturnType<typeof compileEncryptedBook>
type BuildKeys = Awaited<ReturnType<typeof loadOrCreateTestKeys>>

function validateInputs({ book, chapters }: CompiledBook, lockIterations?: number) {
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
}

function previewChapters(chapters: CompiledBook['chapters'], count: number) {
  const excludedChapters = new Set<string>()
  const excludedBlocks = new Set<string>()
  function exclude(chapter: CompiledChapter) {
    excludedChapters.add(chapter.chapterId)
    for (const block of chapter.blocks) excludedBlocks.add(block.id)
    for (const mod of chapter.mods) {
      for (const block of mod.blocks ?? []) excludedBlocks.add(block.id)
    }
  }
  for (const { chapter, locks } of chapters.slice(count)) {
    exclude(chapter)
    for (const lock of locks) exclude(lock.payload)
  }

  function requireLocalReferences(chapter: CompiledChapter) {
    for (const { decay } of chapter.scenes) {
      if (decay.kind === 'chapter' && excludedChapters.has(decay.chapter)) throw new Error('Preview references a later chapter')
    }
    for (const expr of chapter.exprs) {
      let offset = 0
      while (offset < expr.length) {
        const op = expr[offset++]!
        if (op === OP_COPIED || op === OP_SEEN || op === OP_MARKED) {
          const excluded = op === OP_COPIED ? excludedChapters : excludedBlocks
          if (excluded.has(chapter.strings[expr[offset]!]!)) throw new Error('Preview references a later chapter')
        }
        offset += OP_OPERANDS[op]!
      }
    }
  }

  const sample = chapters.slice(0, count)
  for (const { chapter, locks } of sample) {
    requireLocalReferences(chapter)
    for (const lock of locks) requireLocalReferences(lock.payload)
  }
  return sample
}

export async function buildIapFiles(
  compiled: CompiledBook, channel: 'ios' | 'android', keys: BuildKeys,
  previewKey: Uint8Array, count: number, lockIterations?: number,
) {
  if (channel !== 'ios' && channel !== 'android') throw new Error('Invalid mobile channel')
  if (!Number.isSafeInteger(count) || count < 1 || count >= compiled.chapters.length) {
    throw new Error('A preview must leave at least one full chapter for purchase')
  }
  validateInputs(compiled, lockIterations)
  const config: ChannelConfig = { channel, license: 'store-iap', packs: 'bundled', serviceWorker: false, edition: 'full' }
  const sample = { ...compiled, chapters: previewChapters(compiled.chapters, count) }
  const previewFiles = await signedFiles(sample, { ...config, edition: 'preview' }, keys, previewKey, lockIterations)
  const files = await signedFiles(compiled, config, keys, keys.ek, lockIterations)
  return { files, previewFiles }
}

async function signedFiles(
  { book, deck, parts, laws, chapters, glossary, portrait, translations }: CompiledBook,
  config: ChannelConfig, keys: BuildKeys, ringKey: Uint8Array, lockIterations?: number,
) {
  const { contentVersion } = book
  const preview = config.edition === 'preview'
  const scope = preview ? 'preview:' : ''
  const manifest: Manifest = {
    format: MANIFEST_FORMAT, bookId: book.id, contentVersion, minRuntime: MIN_RUNTIME, packs: [], assets: [],
  }
  const files = new Map<string, Uint8Array>()
  const entries: KeyringEntry[] = []
  const lockPacks: PackEntry[] = []

  async function addFile(file: string, bytes: Uint8Array) {
    files.set(file, bytes)
    return { file, size: bytes.length, sha256: await sha256Hex(bytes) }
  }

  async function encryptChunk(chunkId: string, source: string, cek: Uint8Array, filenameId = chunkId) {
    const plaintext = UTF8.encode(source)
    try {
      if (plaintext.length > DEFAULT_MAX_DECOMPRESSED_BYTES) throw new Error('Pack exceeds runtime limit')
      const file = await derivePackFilename(keys.master, filenameId)
      const bytes = await encryptPack(plaintext, { cek, chunkId, contentVersion })
      return addFile(file, bytes)
    } finally {
      plaintext.fill(0)
    }
  }

  async function addPack(kind: 'chapter' | 'deck', chapterId: string, source: string) {
    const chunkId = `${scope}${kind}:${chapterId}`
    const chunkIdHash = await deriveChunkIdHash(chunkId)
    const cek = await deriveCek(keys.master, book.id, chunkId, contentVersion)
    entries.push({ chunkIdHash, contentVersion, isPreview: preview, key: cek })
    manifest.packs.push({ ...await encryptChunk(chunkId, source, cek), kind: preview && kind === 'chapter' ? 'preview' : kind })
  }

  const chapterOrder = chapters.map(({ chapter }) => chapter.chapterId)
  const chapterBlocks = chapters.map(({ chapter }) => chapter.blocks.map(block => block.id))

  async function addChapter({ chapter, locks, interrogations, cardHints }: CompiledBook['chapters'][number]) {
    await addPack('chapter', chapter.chapterId, encodeCompiledChapter(chapter))
    const meta = {
      ...chapterMeta(chapter, book, parts, deck, laws),
      metaFormat: READER_META_FORMAT,
      cardHints,
      glossary: chapterGlossary(chapter, glossary),
      locales: book.locales.length > 1 ? book.locales : undefined,
      translations: serializeTranslations(translations.get(chapter.chapterId)),
      chapterOrder,
      chapterBlocks: chapter.chapterId === chapterOrder[0] ? chapterBlocks : undefined,
      interrogations: interrogations.length ? interrogations : undefined,
      portrait: !preview && chapter.chapterId === chapterOrder.at(-1) ? portrait : undefined,
    }
    const references = []
    for (const { lockId, blockId, hint, answers, payload } of locks) {
      const chunkId = `lock:${lockId}`
      const cek = await deriveCek(keys.master, book.id, scope + chunkId, contentVersion)
      try {
        const pack = await encryptChunk(chunkId, encodeCompiledChapter(payload), cek, scope + chunkId)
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
  try {
    for (const item of chapters) await addChapter(item)
    manifest.packs.push(...lockPacks)
    manifest.assets.push(await addFile(KEYRING, await encodeKeyring(entries, ringKey)))
  } finally {
    for (const entry of entries) entry.key.fill(0)
  }
  manifest.assets.push(await addFile(CHANNEL, UTF8.encode(JSON.stringify(config))))
  const signed = await signManifest(manifest, keys.privateKey, keys.keyId)
  const checked = await verifySignedManifest(signed, new Map([[keys.keyId, keys.publicKey]]))
  if (!checked.ok) throw new Error('Invalid signing key pair')
  if (config.license !== 'store-iap') files.set(PUBLIC_KEY, UTF8.encode(JSON.stringify({ ...keys.publicJwk, kid: keys.keyId })))
  files.set(MANIFEST, UTF8.encode(JSON.stringify(signed)))
  return files
}
