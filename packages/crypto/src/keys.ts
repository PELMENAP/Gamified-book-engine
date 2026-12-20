import { base32Encode } from './base32.ts'
import { PACK_CHUNK_ID_HASH_SIZE, PACK_NONCE_SIZE } from './pack-layout.ts'

export const KEY_SIZE_BYTES = 32
export const ACTIVATION_CODE_BYTES = 16
export const PACK_FILENAME_HMAC_BYTES = 16

const UTF8 = new TextEncoder()

export function toArrayBufferBytes(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(new ArrayBuffer(bytes.byteLength))
  copy.set(bytes)
  return copy
}

function assertKeyLength(bytes: Uint8Array, label: string, length = KEY_SIZE_BYTES): void {
  if (bytes.byteLength !== length) {
    throw new RangeError(`${label} must be ${length} bytes`)
  }
}

export function isEditionKey(key: unknown): key is CryptoKey {
  return typeof CryptoKey !== 'undefined' && key instanceof CryptoKey && key.type === 'secret' &&
    !key.extractable && key.algorithm.name === 'AES-GCM' && 'length' in key.algorithm &&
    key.algorithm.length === KEY_SIZE_BYTES * 8 && key.usages.length === 2 &&
    key.usages.includes('encrypt') && key.usages.includes('decrypt')
}

export async function importAesGcmKey(
  rawKeyBytes: Uint8Array,
  usages: readonly KeyUsage[],
): Promise<CryptoKey> {
  assertKeyLength(rawKeyBytes, 'AES-256-GCM key')
  return globalThis.crypto.subtle.importKey(
    'raw',
    toArrayBufferBytes(rawKeyBytes),
    { name: 'AES-GCM' },
    false,
    usages,
  )
}

async function deriveHkdfKeyBytes(
  secretBytes: Uint8Array,
  saltText: string,
  infoText: string,
  inputBytes = KEY_SIZE_BYTES,
): Promise<Uint8Array<ArrayBuffer>> {
  assertKeyLength(secretBytes, 'HKDF input key', inputBytes)
  const baseKey = await globalThis.crypto.subtle.importKey(
    'raw',
    toArrayBufferBytes(secretBytes),
    { name: 'HKDF' },
    false,
    ['deriveBits'],
  )
  const bits = await globalThis.crypto.subtle.deriveBits(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: toArrayBufferBytes(UTF8.encode(saltText)),
      info: toArrayBufferBytes(UTF8.encode(infoText)),
    },
    baseKey,
    KEY_SIZE_BYTES * 8,
  )
  return new Uint8Array(bits)
}

export async function deriveCek(
  masterKeyBytes: Uint8Array,
  bookId: string,
  chunkId: string,
  contentVersion: number,
): Promise<Uint8Array<ArrayBuffer>> {
  return deriveHkdfKeyBytes(masterKeyBytes, bookId, `gbe:cek:v1|${chunkId}|${contentVersion}`)
}

export async function derivePreviewKey(
  masterKeyBytes: Uint8Array,
  bookId: string,
): Promise<Uint8Array<ArrayBuffer>> {
  return deriveHkdfKeyBytes(masterKeyBytes, bookId, 'gbe:pk:v1')
}

export async function deriveWrapKey(
  ekBytes: Uint8Array,
  bookId: string,
  purpose: string,
): Promise<Uint8Array<ArrayBuffer>> {
  return deriveHkdfKeyBytes(ekBytes, bookId, `gbe:wrap:v1|${purpose}`)
}

export function deriveActivationWrapKey(code: Uint8Array, bookId: string): Promise<Uint8Array<ArrayBuffer>> {
  return deriveHkdfKeyBytes(code, bookId, 'gbe:wrap:v1|wrap', ACTIVATION_CODE_BYTES)
}

export async function deriveChunkIdHash(chunkId: string): Promise<Uint8Array<ArrayBuffer>> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', toArrayBufferBytes(UTF8.encode(chunkId)))
  return new Uint8Array(digest).slice(0, PACK_CHUNK_ID_HASH_SIZE)
}

export async function derivePackFilename(masterKeyBytes: Uint8Array, chunkId: string): Promise<string> {
  assertKeyLength(masterKeyBytes, 'HMAC master key')
  const key = await globalThis.crypto.subtle.importKey(
    'raw',
    toArrayBufferBytes(masterKeyBytes),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const mac = await globalThis.crypto.subtle.sign(
    'HMAC',
    key,
    toArrayBufferBytes(UTF8.encode(chunkId)),
  )
  const truncated = new Uint8Array(mac, 0, PACK_FILENAME_HMAC_BYTES)
  return `${base32Encode(truncated)}.bin`
}

export function generateRandomNonce(): Uint8Array<ArrayBuffer> {
  const nonce = new Uint8Array(new ArrayBuffer(PACK_NONCE_SIZE))
  globalThis.crypto.getRandomValues(nonce)
  return nonce
}
