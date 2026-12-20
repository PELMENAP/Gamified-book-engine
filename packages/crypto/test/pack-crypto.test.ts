import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  decodeKeyring,
  decryptPack,
  deflateRaw,
  deriveCek,
  deriveChunkIdHash,
  derivePackFilename,
  derivePreviewKey,
  deriveWrapKey,
  encodeKeyring,
  encryptPack,
  fromHex,
  inflateRaw,
  KEYRING_HEADER_SIZE,
  PACK_ALG_OFFSET,
  PACK_CHUNK_ID_HASH_OFFSET,
  PACK_CIPHERTEXT_OFFSET,
  PACK_CONTENT_VERSION_OFFSET,
  PACK_MAGIC_OFFSET,
  PACK_NONCE_OFFSET,
  PACK_VERSION_OFFSET,
  toHex,
} from '../src/index.ts'

interface PackCryptoVector {
  testMasterKeyHex: string
  testNonceHex: string
  bookId: string
  chunkId: string
  contentVersion: number
  plaintext: string
  expectedCekHex: string
  expectedPreviewKeyHex: string
  expectedChunkIdHashHex: string
  expectedFilename: string
  expectedPackHex: string
}

const vector = JSON.parse(
  readFileSync(resolve('packages/crypto/vectors/pack-crypto.json'), 'utf8'),
) as PackCryptoVector

const UTF8 = new TextEncoder()
const DECODE_UTF8 = new TextDecoder()

describe('pack crypto golden vectors', () => {
  it('matches deterministic HKDF CEK, PK, chunkIdHash, opaque filename, and full pack bytes', async () => {
    const master = fromHex(vector.testMasterKeyHex)
    const nonce = fromHex(vector.testNonceHex)

    const cek = await deriveCek(master, vector.bookId, vector.chunkId, vector.contentVersion)
    expect(toHex(cek)).toBe(vector.expectedCekHex)

    const pk = await derivePreviewKey(master, vector.bookId)
    expect(toHex(pk)).toBe(vector.expectedPreviewKeyHex)
    expect(toHex(pk)).not.toBe(toHex(cek))

    const wrapA = await deriveWrapKey(cek, vector.bookId, 'license')
    const wrapB = await deriveWrapKey(cek, vector.bookId, 'lock')
    expect(toHex(wrapA)).not.toBe(toHex(wrapB))

    const chunkIdHash = await deriveChunkIdHash(vector.chunkId)
    expect(toHex(chunkIdHash)).toBe(vector.expectedChunkIdHashHex)

    const filename = await derivePackFilename(master, vector.chunkId)
    expect(filename).toBe(vector.expectedFilename)
    expect(filename).not.toContain(vector.chunkId)
    expect(filename.endsWith('.bin')).toBe(true)

    const pack = await encryptPack(UTF8.encode(vector.plaintext), {
      cek,
      chunkId: vector.chunkId,
      contentVersion: vector.contentVersion,
      nonce,
    })
    expect(toHex(pack)).toBe(vector.expectedPackHex)

    const decrypted = await decryptPack(pack, { cek })
    expect(decrypted.ok).toBe(true)
    if (decrypted.ok) {
      expect(DECODE_UTF8.decode(decrypted.plaintext)).toBe(vector.plaintext)
      expect(decrypted.header.contentVersion).toBe(vector.contentVersion)
      expect(toHex(decrypted.header.chunkIdHash)).toBe(vector.expectedChunkIdHashHex)
      expect(toHex(decrypted.header.nonce)).toBe(vector.testNonceHex)
    }
  })
})

describe('pack negative security tests', () => {
  it('rejects every single tampered header byte region, ciphertext byte, tag byte, and wrong key', async () => {
    const cek = fromHex(vector.expectedCekHex)
    const pack = fromHex(vector.expectedPackHex)

    const headerChecks: { offset: number; expected: string }[] = [
      { offset: PACK_MAGIC_OFFSET, expected: 'bad-magic' },
      { offset: PACK_VERSION_OFFSET, expected: 'unsupported-version' },
      { offset: PACK_ALG_OFFSET, expected: 'unsupported-alg' },
      { offset: PACK_CONTENT_VERSION_OFFSET, expected: 'auth-failed' },
      { offset: PACK_CHUNK_ID_HASH_OFFSET, expected: 'auth-failed' },
      { offset: PACK_NONCE_OFFSET, expected: 'auth-failed' },
    ]
    for (const check of headerChecks) {
      const tampered = pack.slice()
      tampered[check.offset] = (tampered[check.offset] ?? 0) ^ 0x01
      const res = await decryptPack(tampered, { cek })
      expect(res.ok).toBe(false)
      if (!res.ok) expect(res.error).toBe(check.expected)
    }

    const tamperedCipher = pack.slice()
    tamperedCipher[PACK_CIPHERTEXT_OFFSET] = (tamperedCipher[PACK_CIPHERTEXT_OFFSET] ?? 0) ^ 0x01
    const cipherRes = await decryptPack(tamperedCipher, { cek })
    expect(cipherRes).toEqual({ ok: false, error: 'auth-failed' })

    const tamperedTag = pack.slice()
    tamperedTag[tamperedTag.length - 1] = (tamperedTag[tamperedTag.length - 1] ?? 0) ^ 0x01
    const tagRes = await decryptPack(tamperedTag, { cek })
    expect(tagRes).toEqual({ ok: false, error: 'auth-failed' })

    const wrongKey = cek.slice()
    wrongKey[0] = (wrongKey[0] ?? 0) ^ 0xff
    const wrongRes = await decryptPack(pack, { cek: wrongKey })
    expect(wrongRes).toEqual({ ok: false, error: 'auth-failed' })
  })

  it('rejects truncated packs without throwing', async () => {
    const cek = fromHex(vector.expectedCekHex)
    const pack = fromHex(vector.expectedPackHex)
    for (const len of [0, 37, 38, 53, pack.length - 1]) {
      const res = await decryptPack(pack.subarray(0, len), { cek })
      expect(res.ok).toBe(false)
    }
  })

  it('generates distinct random nonces across 64 consecutive builds', async () => {
    const cek = fromHex(vector.expectedCekHex)
    const seen = new Set<string>()
    for (let i = 0; i < 64; i++) {
      const pack = await encryptPack(UTF8.encode('тест'), {
        cek,
        chunkId: 'ch01',
        contentVersion: 1,
      })
      const nonceHex = toHex(pack.subarray(PACK_NONCE_OFFSET, PACK_CIPHERTEXT_OFFSET))
      expect(seen.has(nonceHex)).toBe(false)
      seen.add(nonceHex)
    }
    expect(seen.size).toBe(64)
  })

  it('aborts oversize / decompression-bomb payloads cleanly', async () => {
    const big = new Uint8Array(64 * 1024)
    big.fill(0x41)
    const compressed = await deflateRaw(big)
    expect(compressed.byteLength).toBeLessThan(1024)

    const bombed = await inflateRaw(compressed, 4096)
    expect(bombed).toEqual({ ok: false, error: 'oversize' })

    const cek = fromHex(vector.expectedCekHex)
    const pack = await encryptPack(big, { cek, chunkId: 'ch02', contentVersion: 1 })
    const packBomb = await decryptPack(pack, { cek, maxPlaintextBytes: 4096 })
    expect(packBomb).toEqual({ ok: false, error: 'oversize' })
  })
})

describe('keyring.bin codec', () => {
  it('round-trips entries and rejects tampered header, ciphertext, wrong EK, truncation, and duplicates', async () => {
    const ek = fromHex('11'.repeat(32))
    const cek = fromHex(vector.expectedCekHex)
    const pk = fromHex(vector.expectedPreviewKeyHex)
    const hashA = await deriveChunkIdHash('ch01')
    const hashB = await deriveChunkIdHash('preview')

    const entries = [
      { chunkIdHash: hashA, contentVersion: 3, isPreview: false, key: cek },
      { chunkIdHash: hashB, contentVersion: 1, isPreview: true, key: pk },
    ]
    const encoded = await encodeKeyring(entries, ek, { nonce: fromHex(vector.testNonceHex) })
    const decoded = await decodeKeyring(encoded, ek)
    expect(decoded.ok).toBe(true)
    if (decoded.ok) {
      expect(decoded.entries).toHaveLength(2)
      expect(toHex(decoded.entries[0]!.key)).toBe(toHex(cek))
      expect(decoded.entries[0]!.isPreview).toBe(false)
      expect(toHex(decoded.entries[1]!.key)).toBe(toHex(pk))
      expect(decoded.entries[1]!.isPreview).toBe(true)
    }

    const tamperedHeader = encoded.slice()
    tamperedHeader[5] = (tamperedHeader[5] ?? 0) ^ 0x01
    expect(await decodeKeyring(tamperedHeader, ek)).toEqual({ ok: false, error: 'auth-failed' })

    const tamperedBody = encoded.slice()
    tamperedBody[KEYRING_HEADER_SIZE] = (tamperedBody[KEYRING_HEADER_SIZE] ?? 0) ^ 0x01
    expect(await decodeKeyring(tamperedBody, ek)).toEqual({ ok: false, error: 'auth-failed' })

    const wrongEk = fromHex('22'.repeat(32))
    expect(await decodeKeyring(encoded, wrongEk)).toEqual({ ok: false, error: 'auth-failed' })

    expect((await decodeKeyring(encoded.subarray(0, 10), ek)).ok).toBe(false)

    await expect(encodeKeyring([entries[0]!, entries[0]!], ek)).rejects.toThrow()
  })
})
