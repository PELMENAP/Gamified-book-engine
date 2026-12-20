import { MANIFEST_FORMAT, type AssetEntry, type Manifest, type PackKind, type SignedManifest } from '@gbe/format'
import { fromHex, toHex } from './hex.ts'
import { toArrayBufferBytes } from './keys.ts'

const UTF8 = new TextEncoder()
const SIGNING_KEY = { name: 'ECDSA', namedCurve: 'P-256' }
const SIGNATURE = { name: 'ECDSA', hash: 'SHA-256' }
const MAX_MANIFEST_BYTES = 512 * 1024
const MAX_ENTRIES = 2048
const SIGNATURE_BYTES = 64
const HASH_BYTES = 32
const PACK_KINDS: readonly PackKind[] = ['chapter', 'preview', 'portrait', 'lock', 'glossary', 'deck']
const MANIFEST_FIELDS = ['format', 'bookId', 'contentVersion', 'minRuntime', 'packs', 'assets'] as const
const PACK_FIELDS = ['file', 'kind', 'size', 'sha256'] as const
const ASSET_FIELDS = ['file', 'size', 'sha256'] as const

export interface VerifyManifestOptions {
  expectedBookId?: string
  maxBytes?: number
  minContentVersion?: number
}

export type ManifestError =
  | 'invalid-envelope' | 'oversize' | 'invalid-signature' | 'unknown-key' | 'bad-signature'
  | 'invalid-json' | 'invalid-manifest' | 'unsupported-format' | 'book-mismatch' | 'downgrade'
  | 'invalid-file' | 'duplicate-file' | 'invalid-hash'

export type VerifyManifestResult = { ok: true; manifest: Manifest } | { ok: false; error: ManifestError }

export type VerifyPackDigestResult =
  | { ok: true }
  | { ok: false; error: 'size-mismatch' | 'bad-sha256' | 'invalid-hash' }

export async function sha256Bytes(bytes: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  const data = bytes.buffer instanceof ArrayBuffer
    ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    : toArrayBufferBytes(bytes)
  return new Uint8Array(await crypto.subtle.digest('SHA-256', data))
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  return toHex(await sha256Bytes(bytes))
}

export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  let difference = 0
  for (let i = 0; i < a.length; i++) difference |= (a[i] ?? 0) ^ (b[i] ?? 0)
  return difference === 0
}

function isHex(value: unknown, bytes: number): value is string {
  return typeof value === 'string' && value.length === bytes * 2 && /^[0-9a-f]+$/.test(value)
}

export async function verifyPackDigest(bytes: Uint8Array, entry: AssetEntry): Promise<VerifyPackDigestResult> {
  const { size, sha256 } = entry
  if (bytes.length !== size) return { ok: false, error: 'size-mismatch' }
  if (!isHex(sha256, HASH_BYTES)) return { ok: false, error: 'invalid-hash' }
  const expected = fromHex(sha256)
  return constantTimeEqual(await sha256Bytes(bytes), expected)
    ? { ok: true }
    : { ok: false, error: 'bad-sha256' }
}

function isSigningKey(key: CryptoKey, type: 'public' | 'private'): boolean {
  const algorithm = key.algorithm
  return key.type === type && algorithm.name === SIGNING_KEY.name &&
    'namedCurve' in algorithm && algorithm.namedCurve === SIGNING_KEY.namedCurve
}

export async function exportSigningPublicKeyJwk(key: CryptoKey): Promise<JsonWebKey> {
  if (!isSigningKey(key, 'public')) throw new TypeError('Expected ECDSA P-256 public key')
  return crypto.subtle.exportKey('jwk', key)
}

export async function importSigningPublicKeyJwk(jwk: JsonWebKey): Promise<CryptoKey> {
  if ('d' in jwk) throw new TypeError('Expected public JWK')
  return crypto.subtle.importKey('jwk', jwk, SIGNING_KEY, true, ['verify'])
}

function hasFields<const K extends string>(value: unknown, fields: readonly K[]): value is Record<K, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) &&
    Object.keys(value).length === fields.length && fields.every(field => Object.hasOwn(value, field))
}

function nonEmpty(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function isFile(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(value) &&
    !value.includes('..') && !value.endsWith('.')
}

function isKind(value: unknown): value is PackKind {
  return typeof value === 'string' && PACK_KINDS.some(kind => kind === value)
}

function isList(value: unknown): value is unknown[] {
  return Array.isArray(value) && value.length <= MAX_ENTRIES
}

function isEntry(value: unknown, pack: boolean): value is Record<keyof AssetEntry, unknown> & { kind?: unknown } {
  return pack ? hasFields(value, PACK_FIELDS) : hasFields(value, ASSET_FIELDS)
}

function validateManifest(value: unknown): VerifyManifestResult {
  if (!hasFields(value, MANIFEST_FIELDS)) return { ok: false, error: 'invalid-manifest' }
  const { format, bookId, contentVersion, minRuntime, packs, assets } = value
  if (format !== MANIFEST_FORMAT) return { ok: false, error: 'unsupported-format' }
  if (!nonEmpty(bookId) || !nonEmpty(minRuntime) || typeof contentVersion !== 'number' ||
      !Number.isSafeInteger(contentVersion) || contentVersion < 1 || !isList(packs) || !isList(assets)) {
    return { ok: false, error: 'invalid-manifest' }
  }
  const manifest: Manifest = { format, bookId, contentVersion, minRuntime, packs: [], assets: [] }
  const files = new Set<string>()
  for (const isPack of [true, false]) {
    const list = isPack ? packs : assets
    for (const entry of list) {
      if (!isEntry(entry, isPack)) return { ok: false, error: 'invalid-manifest' }
      const { file, size, sha256 } = entry
      if (!isFile(file)) return { ok: false, error: 'invalid-file' }
      if (files.has(file)) return { ok: false, error: 'duplicate-file' }
      files.add(file)
      if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0) {
        return { ok: false, error: 'invalid-manifest' }
      }
      if (!isHex(sha256, HASH_BYTES)) return { ok: false, error: 'invalid-hash' }
      if (isPack) {
        const { kind } = entry
        if (!isKind(kind)) return { ok: false, error: 'invalid-manifest' }
        manifest.packs.push({ file, kind, size, sha256 })
      } else {
        manifest.assets.push({ file, size, sha256 })
      }
    }
  }
  return { ok: true, manifest }
}

export async function signManifest(manifest: Manifest, privateKey: CryptoKey, keyId: string): Promise<SignedManifest> {
  if (!nonEmpty(keyId) || !isSigningKey(privateKey, 'private')) throw new TypeError('Invalid signing key or id')
  const result = validateManifest(manifest)
  if (!result.ok) throw new TypeError(result.error)
  const text = JSON.stringify(result.manifest)
  const bytes = UTF8.encode(text)
  if (bytes.length > MAX_MANIFEST_BYTES) throw new RangeError('oversize')
  const signature = await crypto.subtle.sign(SIGNATURE, privateKey, bytes)
  return { manifest: text, signature: toHex(new Uint8Array(signature)), keyId }
}

export async function verifySignedManifest(
  rawSigned: unknown,
  trustedPublicKeys: ReadonlyMap<string, CryptoKey>,
  options: VerifyManifestOptions = {},
): Promise<VerifyManifestResult> {
  if (!hasFields(rawSigned, ['manifest', 'signature', 'keyId'])) return { ok: false, error: 'invalid-envelope' }
  const { manifest, signature, keyId } = rawSigned
  if (typeof manifest !== 'string' || !nonEmpty(keyId)) return { ok: false, error: 'invalid-envelope' }
  const { maxBytes = MAX_MANIFEST_BYTES, expectedBookId, minContentVersion } = options
  if (!Number.isSafeInteger(maxBytes) || manifest.length > maxBytes) return { ok: false, error: 'oversize' }
  const bytes = UTF8.encode(manifest)
  if (bytes.length > maxBytes) return { ok: false, error: 'oversize' }
  if (!isHex(signature, SIGNATURE_BYTES)) return { ok: false, error: 'invalid-signature' }
  const key = trustedPublicKeys.get(keyId)
  if (!key) return { ok: false, error: 'unknown-key' }
  try {
    if (!isSigningKey(key, 'public') ||
        !await crypto.subtle.verify(SIGNATURE, key, toArrayBufferBytes(fromHex(signature)), bytes)) {
      return { ok: false, error: 'bad-signature' }
    }
  } catch {
    return { ok: false, error: 'bad-signature' }
  }

  if (/[\uD800-\uDFFF]/u.test(manifest)) return { ok: false, error: 'invalid-json' }
  let parsed: unknown
  try {
    parsed = JSON.parse(manifest)
  } catch {
    return { ok: false, error: 'invalid-json' }
  }
  const result = validateManifest(parsed)
  if (!result.ok) return result
  if (expectedBookId !== undefined && result.manifest.bookId !== expectedBookId) {
    return { ok: false, error: 'book-mismatch' }
  }
  if (minContentVersion !== undefined && result.manifest.contentVersion < minContentVersion) {
    return { ok: false, error: 'downgrade' }
  }
  return result
}
