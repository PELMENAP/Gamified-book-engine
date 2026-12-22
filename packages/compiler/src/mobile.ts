import { lstatSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { derivePreviewKey, exportSigningPublicKeyJwk, KEY_SIZE_BYTES, toHex } from '@gbe/crypto'
import { loadBook } from './book-loader.ts'
import { buildIapFiles, buildTestChannel } from './encrypt.ts'
import { compileEncryptedBook } from './pipeline.ts'
import { bookTestDirectory } from './test-directory.ts'
import { loadExistingTestKeys, loadOrCreateTestKeys } from './test-keys.ts'

function purchaseDirectory(root: string) {
  let work = root
  for (const component of ['keys', 'gbe-mobile-iap-test']) {
    work = join(work, component)
    if (!lstatSync(work, { throwIfNoEntry: false })) mkdirSync(work, { mode: 0o700 })
    if (!lstatSync(work).isDirectory()) throw new Error('Invalid mobile test directory')
  }
  return work
}

function keyParts(bytes: Uint8Array) {
  const mask = crypto.getRandomValues(new Uint8Array(KEY_SIZE_BYTES))
  try {
    for (let i = 0; i < mask.length; i++) bytes[i] = bytes[i]! ^ mask[i]!
    return [toHex(mask), toHex(bytes)] as const
  } finally {
    mask.fill(0)
    bytes.fill(0)
  }
}

export async function buildMobileFixture(
  root: string, bookDir: string, channel: 'ios' | 'android', iterations?: number,
) {
  const { book, errors } = loadBook(bookDir)
  if (errors.length || !book) throw new Error('Invalid mobile book')
  const work = bookTestDirectory(root, 'gbe-mobile-test', book.id)
  await buildTestChannel(work, bookDir, channel, false, iterations)
  const dir = join(work, 'dist', channel)
  const files = new Map<string, Uint8Array>()
  for (const file of readdirSync(dir, { withFileTypes: true })) {
    if (!file.isFile() || !/^(?:manifest\.json|channel\.json|keyring\.bin|[a-z2-7]{26}\.bin)$/.test(file.name)) continue
    files.set(file.name, readFileSync(join(dir, file.name)))
  }
  const { keyId, publicKey, ek, master } = await loadExistingTestKeys(work, book.id, 'full')
  master.fill(0)
  const parts = keyParts(ek)
  const trust = { bookId: book.id, publicKey: { ...await exportSigningPublicKeyJwk(publicKey), kid: keyId } }
  return { files, trust, parts }
}

export async function buildMobileIapFixture(
  root: string, bookDir: string, channel: 'ios' | 'android', previewChapters: number, iterations?: number,
) {
  const compiled = compileEncryptedBook(bookDir, false)
  if (!Number.isSafeInteger(previewChapters) || previewChapters < 1 || previewChapters >= compiled.chapters.length) {
    throw new Error('Invalid number of preview chapters')
  }
  const bookId = compiled.book.id
  const work = purchaseDirectory(root)
  const keys = await loadOrCreateTestKeys(work, bookId, 'full')
  let preview: Uint8Array | undefined
  try {
    preview = await derivePreviewKey(keys.master, bookId)
    const packages = await buildIapFiles(compiled, channel, keys, preview, previewChapters, iterations)
    const trust = { bookId, publicKey: { ...keys.publicJwk, kid: keys.keyId } }
    return { ...packages, trust, parts: keyParts(keys.ek), previewParts: keyParts(preview) }
  } finally {
    keys.master.fill(0)
    keys.ek.fill(0)
    preview?.fill(0)
  }
}
