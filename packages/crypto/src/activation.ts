import { base32Decode, base32Encode } from './base32.ts'
import { KEYRING_ENTRY_SIZE, KEYRING_MIN_SIZE } from './keyring-layout.ts'
import { decodeKeyring, encodeKeyring, type KeyringEntry } from './keyring.ts'
import { ACTIVATION_CODE_BYTES, deriveActivationWrapKey, deriveChunkIdHash, importAesGcmKey } from './keys.ts'
import { constantTimeEqual, sha256Hex } from './manifest.ts'

export const ACTIVATION_VERSION = 1
export const ACTIVATION_FILE_BYTES = KEYRING_MIN_SIZE + KEYRING_ENTRY_SIZE

const CODE_LENGTH = Math.ceil(ACTIVATION_CODE_BYTES * 8 / 5)
const MAX_INPUT_LENGTH = 64
const ENTRY_ID = `gbe:activation:v${ACTIVATION_VERSION}`

export function generateActivationCode(): string {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(ACTIVATION_CODE_BYTES))
  return base32Encode(bytes).toUpperCase().replace(/.{5}(?=.{6})/g, '$&-')
}

function decodeCode(input: string): Uint8Array | null {
  if (typeof input !== 'string' || input.length > MAX_INPUT_LENGTH || /[^A-Za-z2-7 \t\r\n-]/.test(input)) return null
  const code = input.replace(/[ \t\r\n-]/g, '').toLowerCase()
  return code.length === CODE_LENGTH ? base32Decode(code) : null
}

export function normalizeActivationCode(input: string): string | null {
  const bytes = decodeCode(input)
  return bytes === null ? null : base32Encode(bytes)
}

export async function activationFilename(code: string): Promise<string> {
  const canonical = normalizeActivationCode(code)
  if (canonical === null) throw new RangeError('Invalid activation code')
  const hash = await sha256Hex(new TextEncoder().encode('lookup' + canonical))
  return hash + '.bin'
}

export async function wrapActivationKey(
  code: string,
  bookId: string,
  ek: Uint8Array,
): Promise<Uint8Array<ArrayBuffer>> {
  const decoded = decodeCode(code)
  if (decoded === null || !bookId.trim()) throw new RangeError('Invalid activation parameters')
  const chunkIdHash = await deriveChunkIdHash(ENTRY_ID)
  const wrapKey = await deriveActivationWrapKey(decoded, bookId)
  try {
    return await encodeKeyring([{ chunkIdHash, contentVersion: ACTIVATION_VERSION, isPreview: false, key: ek }], wrapKey)
  } finally {
    wrapKey.fill(0)
  }
}

async function importActivationEntry(entry: KeyringEntry): Promise<CryptoKey | null> {
  try {
    if (entry.isPreview || entry.contentVersion !== ACTIVATION_VERSION ||
      !constantTimeEqual(entry.chunkIdHash, await deriveChunkIdHash(ENTRY_ID))) return null
    return await importAesGcmKey(entry.key, ['encrypt', 'decrypt'])
  } finally {
    entry.key.fill(0)
  }
}

export async function unwrapActivationKey(code: string, bookId: string, bytes: Uint8Array): Promise<CryptoKey | null> {
  if (bytes.byteLength !== ACTIVATION_FILE_BYTES || !bookId.trim()) return null
  const decoded = decodeCode(code)
  if (decoded === null) return null
  const wrapKey = await deriveActivationWrapKey(decoded, bookId)
  try {
    const ring = await decodeKeyring(bytes, wrapKey)
    if (!ring.ok || ring.entries.length !== 1) return null
    return ring.entries[0] ? importActivationEntry(ring.entries[0]) : null
  } finally {
    wrapKey.fill(0)
  }
}
