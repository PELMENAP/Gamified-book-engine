import {
  base32Decode,
  constantTimeEqual,
  decodePackHeader,
  decryptPack,
  deriveChunkIdHash,
  isEditionKey,
  isKnowledgeLock,
  isWrappedLockCek,
  PACK_FILENAME_HMAC_BYTES,
  unlockKnowledgeLock,
  unwrapOpenedLock,
  verifyPackDigest,
  wrapOpenedLock,
  type KnowledgeLock,
} from '@gbe/crypto'
import { isBlockId, SAVE_SCHEMA_VERSION, type BlockId, type LockId, type Manifest, type SaveFile } from '@gbe/format'
import type { KeyPort, PackPort } from './ports.ts'

const MAX_LOCKS = 2048
const LOCK_ID = /^[a-zA-Z0-9._-]{1,256}$/
const FILE_STEM_LENGTH = Math.ceil(PACK_FILENAME_HMAC_BYTES * 8 / 5)
const REFERENCE_FIELDS = ['lockId', 'hint', 'blockId', 'file', 'record'] as const

export interface LockReference {
  lockId: LockId
  hint: string
  blockId: BlockId
  file: string
  record: KnowledgeLock
}

export interface LoadLockOptions {
  manifest: Manifest
  reference: LockReference
  save: SaveFile
  keys: KeyPort<CryptoKey>
  packs: Pick<PackPort, 'getPack'>
  answer?: string
}

export interface LoadedLock {
  plaintext: Uint8Array<ArrayBuffer>
  save: SaveFile
}

function isLockReference(value: unknown): value is LockReference {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== REFERENCE_FIELDS.length ||
      !REFERENCE_FIELDS.every(field => Object.hasOwn(value, field))) return false
  const { lockId, hint, blockId, file, record } = value as Record<string, unknown>
  return typeof lockId === 'string' && LOCK_ID.test(lockId) && typeof hint === 'string' && LOCK_ID.test(hint) &&
    typeof blockId === 'string' && isBlockId(blockId) && typeof file === 'string' &&
    file.length === FILE_STEM_LENGTH + '.bin'.length && file.endsWith('.bin') &&
    base32Decode(file.slice(0, FILE_STEM_LENGTH))?.length === PACK_FILENAME_HMAC_BYTES && isKnowledgeLock(record)
}

export function isLockReferences(value: unknown): value is LockReference[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_LOCKS) return false
  const ids = new Set<string>()
  const blocks = new Set<string>()
  const files = new Set<string>()
  for (const reference of value) {
    if (!isLockReference(reference) || ids.has(reference.lockId) ||
        blocks.has(reference.blockId) || files.has(reference.file)) return false
    ids.add(reference.lockId)
    blocks.add(reference.blockId)
    files.add(reference.file)
  }
  return true
}

function snapshotSave(save: SaveFile, manifest: Manifest): SaveFile | null {
  if (save.schemaVersion !== SAVE_SCHEMA_VERSION || save.bookId !== manifest.bookId ||
      save.contentVersion !== manifest.contentVersion || !Array.isArray(save.locks) || save.locks.length > MAX_LOCKS) return null
  const seen = new Set<string>()
  const locks = []
  for (const entry of save.locks) {
    if (Object.keys(entry).length !== 2 || !Object.hasOwn(entry, 'lock') || !Object.hasOwn(entry, 'wrappedCek')) return null
    const { lock, wrappedCek } = entry
    if (typeof lock !== 'string' || !LOCK_ID.test(lock) || seen.has(lock) || !isWrappedLockCek(wrappedCek)) return null
    seen.add(lock)
    locks.push({ lock, wrappedCek })
  }
  return { ...save, locks }
}

export async function loadLock(options: LoadLockOptions): Promise<LoadedLock | null> {
  try {
    const { manifest, reference, keys, packs, answer } = options
    if (!isLockReference(reference)) return null
    const { lockId, file } = reference
    const { bookId, contentVersion } = manifest
    const signed = manifest.packs.find(pack => pack.file === file)
    if (signed?.kind !== 'lock') return null
    const entry = { ...signed }
    const save = snapshotSave(options.save, manifest)
    if (!save) return null
    const previous = save.locks.find(item => item.lock === lockId)
    if (!previous && (answer === undefined || save.locks.length === MAX_LOCKS)) return null
    const record = { ...reference.record, copies: reference.record.copies.slice() }

    const ek = await keys.loadEditionKey()
    if (!isEditionKey(ek)) return null
    const bytes = await packs.getPack(file)
    if (bytes.length !== entry.size) return null
    const pack = new Uint8Array(bytes)
    if (!(await verifyPackDigest(pack, entry)).ok) return null
    const decoded = decodePackHeader(pack)
    if (!decoded.ok || decoded.header.contentVersion !== contentVersion ||
        !constantTimeEqual(decoded.header.chunkIdHash, await deriveChunkIdHash(`lock:${lockId}`))) return null

    const context = { bookId, lockId, contentVersion }
    const cek = answer !== undefined
      ? await unlockKnowledgeLock(context, record, answer)
      : await unwrapOpenedLock(context, previous?.wrappedCek ?? '', ek)
    if (!cek) return null
    try {
      const result = await decryptPack(pack, { cek })
      if (!result.ok) return null
      if (answer !== undefined) {
        const wrappedCek = await wrapOpenedLock(context, cek, ek)
        if (previous) previous.wrappedCek = wrappedCek
        else save.locks.push({ lock: lockId, wrappedCek })
      }
      return { plaintext: result.plaintext, save }
    } finally {
      cek.fill(0)
    }
  } catch {
    return null
  }
}
