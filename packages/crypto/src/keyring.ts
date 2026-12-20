import { toHex } from './hex.ts'
import { importAesGcmKey, isEditionKey, toArrayBufferBytes } from './keys.ts'
import {
  KEYRING_CIPHERTEXT_OFFSET,
  KEYRING_ENTRY_COUNT_OFFSET,
  KEYRING_ENTRY_FLAG_PREVIEW,
  KEYRING_ENTRY_FLAGS_OFFSET,
  KEYRING_ENTRY_HASH_OFFSET,
  KEYRING_ENTRY_HASH_SIZE,
  KEYRING_ENTRY_KEY_OFFSET,
  KEYRING_ENTRY_KEY_SIZE,
  KEYRING_ENTRY_SIZE,
  KEYRING_ENTRY_VERSION_OFFSET,
  KEYRING_GCM_TAG_SIZE,
  KEYRING_HEADER_SIZE,
  KEYRING_MAGIC,
  KEYRING_MAGIC_OFFSET,
  KEYRING_MAGIC_SIZE,
  KEYRING_MAX_ENTRIES,
  KEYRING_MIN_SIZE,
  KEYRING_NONCE_OFFSET,
  KEYRING_NONCE_SIZE,
  KEYRING_VERSION,
  KEYRING_VERSION_OFFSET,
} from './keyring-layout.ts'

export interface KeyringEntry {
  chunkIdHash: Uint8Array
  contentVersion: number
  isPreview: boolean
  key: Uint8Array
}

export type KeyringError =
  | 'too-short'
  | 'bad-magic'
  | 'unsupported-version'
  | 'too-many-entries'
  | 'auth-failed'
  | 'invalid-payload'
  | 'duplicate-entry'

export type DecodeKeyringResult =
  | { ok: true; entries: KeyringEntry[] }
  | { ok: false; error: KeyringError }

export interface EncodeKeyringOptions {
  nonce?: Uint8Array
}

function generateKeyringNonce(): Uint8Array<ArrayBuffer> {
  const nonce = new Uint8Array(new ArrayBuffer(KEYRING_NONCE_SIZE))
  globalThis.crypto.getRandomValues(nonce)
  return nonce
}

export async function encodeKeyring(
  entries: readonly KeyringEntry[],
  ekBytes: Uint8Array,
  options: EncodeKeyringOptions = {},
): Promise<Uint8Array<ArrayBuffer>> {
  if (entries.length > KEYRING_MAX_ENTRIES) {
    throw new RangeError(`keyring exceeds maximum of ${KEYRING_MAX_ENTRIES} entries`)
  }
  const nonce = options.nonce !== undefined ? toArrayBufferBytes(options.nonce) : generateKeyringNonce()
  if (nonce.byteLength !== KEYRING_NONCE_SIZE) {
    throw new RangeError(`keyring nonce must be ${KEYRING_NONCE_SIZE} bytes`)
  }

  const seen = new Set<string>()
  const payload = new Uint8Array(new ArrayBuffer(entries.length * KEYRING_ENTRY_SIZE))
  const payloadView = new DataView(payload.buffer)
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]
    if (entry === undefined) continue
    if (entry.chunkIdHash.byteLength !== KEYRING_ENTRY_HASH_SIZE) {
      throw new RangeError(`entry chunkIdHash must be ${KEYRING_ENTRY_HASH_SIZE} bytes`)
    }
    if (entry.key.byteLength !== KEYRING_ENTRY_KEY_SIZE) {
      throw new RangeError(`entry key must be ${KEYRING_ENTRY_KEY_SIZE} bytes`)
    }
    if (!Number.isInteger(entry.contentVersion) || entry.contentVersion < 0 || entry.contentVersion > 0xffffffff) {
      throw new RangeError('entry contentVersion range')
    }
    const dupKey = `${toHex(entry.chunkIdHash)}:${entry.contentVersion}`
    if (seen.has(dupKey)) throw new RangeError(`duplicate keyring entry ${dupKey}`)
    seen.add(dupKey)

    const base = i * KEYRING_ENTRY_SIZE
    payload.set(entry.chunkIdHash, base + KEYRING_ENTRY_HASH_OFFSET)
    payloadView.setUint32(base + KEYRING_ENTRY_VERSION_OFFSET, entry.contentVersion, true)
    payload[base + KEYRING_ENTRY_FLAGS_OFFSET] = entry.isPreview ? KEYRING_ENTRY_FLAG_PREVIEW : 0
    payload.set(entry.key, base + KEYRING_ENTRY_KEY_OFFSET)
  }

  const header = new Uint8Array(new ArrayBuffer(KEYRING_HEADER_SIZE))
  for (let i = 0; i < KEYRING_MAGIC_SIZE; i++) {
    header[KEYRING_MAGIC_OFFSET + i] = KEYRING_MAGIC.charCodeAt(i)
  }
  header[KEYRING_VERSION_OFFSET] = KEYRING_VERSION
  new DataView(header.buffer).setUint16(KEYRING_ENTRY_COUNT_OFFSET, entries.length, true)
  header.set(nonce, KEYRING_NONCE_OFFSET)

  const aesKey = await importAesGcmKey(ekBytes, ['encrypt'])
  const encrypted = new Uint8Array(
    await globalThis.crypto.subtle.encrypt(
      {
        name: 'AES-GCM',
        iv: nonce,
        additionalData: header,
        tagLength: KEYRING_GCM_TAG_SIZE * 8,
      },
      aesKey,
      payload,
    ),
  )

  const out = new Uint8Array(new ArrayBuffer(KEYRING_HEADER_SIZE + encrypted.byteLength))
  out.set(header, 0)
  out.set(encrypted, KEYRING_CIPHERTEXT_OFFSET)
  return out
}

export async function decodeKeyring(bytes: Uint8Array, ekBytes: Uint8Array): Promise<DecodeKeyringResult> {
  return readKeyring(bytes, ekBytes)
}

export async function decodeKeyringWithKey(bytes: Uint8Array, ek: CryptoKey): Promise<DecodeKeyringResult> {
  if (!isEditionKey(ek)) return { ok: false, error: 'auth-failed' }
  return readKeyring(bytes, ek)
}

async function readKeyring(bytes: Uint8Array, ek: Uint8Array | CryptoKey): Promise<DecodeKeyringResult> {
  if (bytes.byteLength < KEYRING_MIN_SIZE) return { ok: false, error: 'too-short' }
  for (let i = 0; i < KEYRING_MAGIC_SIZE; i++) {
    if (bytes[KEYRING_MAGIC_OFFSET + i] !== KEYRING_MAGIC.charCodeAt(i)) {
      return { ok: false, error: 'bad-magic' }
    }
  }
  const version = bytes[KEYRING_VERSION_OFFSET] ?? 0
  if (version !== KEYRING_VERSION) return { ok: false, error: 'unsupported-version' }

  const headerView = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const entryCount = headerView.getUint16(KEYRING_ENTRY_COUNT_OFFSET, true)
  if (entryCount > KEYRING_MAX_ENTRIES) return { ok: false, error: 'too-many-entries' }
  if (bytes.byteLength !== KEYRING_MIN_SIZE + entryCount * KEYRING_ENTRY_SIZE) {
    return { ok: false, error: 'auth-failed' }
  }

  const nonce = bytes.subarray(KEYRING_NONCE_OFFSET, KEYRING_NONCE_OFFSET + KEYRING_NONCE_SIZE)
  const header = bytes.subarray(0, KEYRING_HEADER_SIZE)
  let payload: Uint8Array
  try {
    const aesKey = ek instanceof Uint8Array ? await importAesGcmKey(ek, ['decrypt']) : ek
    const decrypted = await globalThis.crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: toArrayBufferBytes(nonce),
        additionalData: toArrayBufferBytes(header),
        tagLength: KEYRING_GCM_TAG_SIZE * 8,
      },
      aesKey,
      toArrayBufferBytes(bytes.subarray(KEYRING_CIPHERTEXT_OFFSET)),
    )
    payload = new Uint8Array(decrypted)
  } catch {
    return { ok: false, error: 'auth-failed' }
  }

  try {
    return parseKeyringEntries(payload, entryCount)
  } finally {
    payload.fill(0)
  }
}

function parseKeyringEntries(payload: Uint8Array, entryCount: number): DecodeKeyringResult {
  if (payload.byteLength !== entryCount * KEYRING_ENTRY_SIZE) {
    return { ok: false, error: 'invalid-payload' }
  }
  const payloadView = new DataView(payload.buffer, payload.byteOffset, payload.byteLength)
  const seen = new Set<string>()
  const entries: KeyringEntry[] = []
  for (let i = 0; i < entryCount; i++) {
    const base = i * KEYRING_ENTRY_SIZE
    const chunkIdHash = payload.slice(
      base + KEYRING_ENTRY_HASH_OFFSET,
      base + KEYRING_ENTRY_HASH_OFFSET + KEYRING_ENTRY_HASH_SIZE,
    )
    const contentVersion = payloadView.getUint32(base + KEYRING_ENTRY_VERSION_OFFSET, true)
    const flags = payload[base + KEYRING_ENTRY_FLAGS_OFFSET] ?? 0
    if (flags !== 0 && flags !== KEYRING_ENTRY_FLAG_PREVIEW) return { ok: false, error: 'invalid-payload' }
    const key = payload.slice(
      base + KEYRING_ENTRY_KEY_OFFSET,
      base + KEYRING_ENTRY_KEY_OFFSET + KEYRING_ENTRY_KEY_SIZE,
    )
    const dupKey = `${toHex(chunkIdHash)}:${contentVersion}`
    if (seen.has(dupKey)) return { ok: false, error: 'duplicate-entry' }
    seen.add(dupKey)
    entries.push({
      chunkIdHash,
      contentVersion,
      isPreview: (flags & KEYRING_ENTRY_FLAG_PREVIEW) !== 0,
      key,
    })
  }
  return { ok: true, entries }
}
