import { deflateRaw, inflateRaw } from './compression.ts'
import type { InflateError } from './compression.ts'
import { deriveChunkIdHash, generateRandomNonce, importAesGcmKey, toArrayBufferBytes } from './keys.ts'
import { decodePackHeader, encodePackHeader, packHeaderBytes } from './pack-header.ts'
import type { PackHeader, PackHeaderError } from './pack-header.ts'
import {
  PACK_ALG_AES256GCM_DEFLATE_RAW,
  PACK_CIPHERTEXT_OFFSET,
  PACK_GCM_TAG_SIZE,
  PACK_HEADER_SIZE,
  PACK_NONCE_SIZE,
  PACK_VERSION,
} from './pack-layout.ts'

export type PackDecryptError = PackHeaderError | 'unsupported-alg' | 'auth-failed' | InflateError

export interface EncryptPackOptions {
  cek: Uint8Array
  chunkId: string
  contentVersion: number
  nonce?: Uint8Array
}

export interface DecryptPackOptions {
  cek: Uint8Array
  maxPlaintextBytes?: number
}

export type DecryptPackResult =
  | { ok: true; header: PackHeader; plaintext: Uint8Array<ArrayBuffer> }
  | { ok: false; error: PackDecryptError }

export async function encryptPack(plaintext: Uint8Array, options: EncryptPackOptions): Promise<Uint8Array<ArrayBuffer>> {
  const nonce = options.nonce !== undefined ? toArrayBufferBytes(options.nonce) : generateRandomNonce()
  if (nonce.byteLength !== PACK_NONCE_SIZE) {
    throw new RangeError(`nonce must be ${PACK_NONCE_SIZE} bytes`)
  }
  const compressed = await deflateRaw(plaintext)
  const chunkIdHash = await deriveChunkIdHash(options.chunkId)
  const header = encodePackHeader({
    version: PACK_VERSION,
    alg: PACK_ALG_AES256GCM_DEFLATE_RAW,
    contentVersion: options.contentVersion,
    chunkIdHash,
    nonce,
  })
  const key = await importAesGcmKey(options.cek, ['encrypt'])
  const encrypted = new Uint8Array(
    await globalThis.crypto.subtle.encrypt(
      {
        name: 'AES-GCM',
        iv: nonce,
        additionalData: toArrayBufferBytes(header),
        tagLength: PACK_GCM_TAG_SIZE * 8,
      },
      key,
      compressed,
    ),
  )
  const out = new Uint8Array(new ArrayBuffer(PACK_HEADER_SIZE + encrypted.byteLength))
  out.set(header, 0)
  out.set(encrypted, PACK_CIPHERTEXT_OFFSET)
  return out
}

export async function decryptPack(pack: Uint8Array, options: DecryptPackOptions): Promise<DecryptPackResult> {
  const decoded = decodePackHeader(pack)
  if (!decoded.ok) return { ok: false, error: decoded.error }
  if (decoded.header.alg !== PACK_ALG_AES256GCM_DEFLATE_RAW) {
    return { ok: false, error: 'unsupported-alg' }
  }
  let compressed: Uint8Array
  try {
    const key = await importAesGcmKey(options.cek, ['decrypt'])
    const decrypted = await globalThis.crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: toArrayBufferBytes(decoded.header.nonce),
        additionalData: toArrayBufferBytes(packHeaderBytes(pack)),
        tagLength: PACK_GCM_TAG_SIZE * 8,
      },
      key,
      toArrayBufferBytes(pack.subarray(PACK_CIPHERTEXT_OFFSET)),
    )
    compressed = new Uint8Array(decrypted)
  } catch {
    return { ok: false, error: 'auth-failed' }
  }
  const inflated =
    options.maxPlaintextBytes !== undefined
      ? await inflateRaw(compressed, options.maxPlaintextBytes)
      : await inflateRaw(compressed)
  if (!inflated.ok) return { ok: false, error: inflated.error }
  return { ok: true, header: decoded.header, plaintext: inflated.bytes }
}
