import { describe, expect, it } from 'vitest'
import {
  ACTIVATION_FILE_BYTES, ACTIVATION_VERSION, activationFilename, base32Decode, decodeKeyring, decodeKeyringWithKey, deriveChunkIdHash,
  deriveWrapKey, encodeKeyring, fromHex, generateActivationCode, importAesGcmKey, isEditionKey,
  KEY_SIZE_BYTES, KEYRING_NONCE_OFFSET, KEYRING_NONCE_SIZE, normalizeActivationCode, unwrapActivationKey,
  wrapActivationKey,
} from '../src/index.ts'
import { deriveActivationWrapKey } from '../src/keys.ts'

const canonical = 'mzxw6ytbojtg633cmfzgm33pmi'
const grouped = 'MZXW6-YTBOJ-TG633-CMFZG-M33PMI'
const bookId = 'test-book'
const edition = new Uint8Array(KEY_SIZE_BYTES).fill(42)
const fixture = fromHex(
  '424b5231010100000102030405060708090a0b11ee124643e60f46f3bd27969a0a92d65c6100c6890108acd770f4' +
  '14861d7b7e79e478d57bd4552409d26563122b59d9b3462a998f4036de5ceb955265f41107e01cd748eb',
)

describe('activation codes', () => {
  it('generates grouped codes carrying 128 random bits', () => {
    const codes = new Set<string>()
    for (let i = 0; i < 32; i++) {
      const code = generateActivationCode()
      expect(/^(?:[A-Z2-7]{5}-){4}[A-Z2-7]{6}$/.test(code)).toBe(true)
      const normalized = normalizeActivationCode(code)
      expect(base32Decode(normalized ?? '')?.byteLength).toBe(16)
      codes.add(code)
    }
    expect(codes.size).toBe(32)
  })

  it('hashes only the canonical ASCII code with the lookup domain', async () => {
    const filename = 'a70262a4ca67adb5e9b4fd163546eac964d301e975539362f4063b22c0729dbe.bin'
    for (const code of [canonical, grouped, '\tMzXw6 YTBOJ-TG633 CMFZG-m33pmi\r\n', canonical.padStart(64)]) {
      expect(normalizeActivationCode(code)).toBe(canonical)
      expect(await activationFilename(code)).toBe(filename)
    }
  })

  it('rejects invalid alphabets, padding, wrong lengths, excessive input and nonzero leftover bits', async () => {
    const prefix = canonical.slice(0, -1)
    for (const code of ['', prefix, canonical + 'a', canonical.padStart(65), prefix + 'j', prefix + 'k',
      prefix + 'l', prefix + '0', prefix + '1', prefix + '8', prefix + '=', 'K' + canonical.slice(1),
      canonical + '.', canonical + '\u00a0', canonical + '\0']) {
      expect(normalizeActivationCode(code)).toBeNull()
      expect(await unwrapActivationKey(code, bookId, fixture)).toBeNull()
    }
    await expect(activationFilename('invalid')).rejects.toThrow('Invalid activation code')
    await expect(wrapActivationKey('invalid', bookId, edition)).rejects.toThrow('Invalid activation parameters')
  })
})

describe('activation file', () => {
  it('opens a fixed activation vector and uses the recovered EK to decrypt keyring.bin', async () => {
    expect(ACTIVATION_VERSION).toBe(1)
    const key = await unwrapActivationKey(grouped, bookId, fixture)
    if (!isEditionKey(key)) throw new Error('Expected an edition key')
    expect(key.extractable).toBe(false)
    expect(key.algorithm).toMatchObject({ name: 'AES-GCM', length: 256 })
    expect([...key.usages].sort()).toEqual(['decrypt', 'encrypt'])
    await expect(crypto.subtle.exportKey('raw', key)).rejects.toThrow()

    const chunkIdHash = await deriveChunkIdHash('sample')
    const entry = { chunkIdHash, contentVersion: 3, isPreview: false, key: new Uint8Array(KEY_SIZE_BYTES).fill(9) }
    const ring = await encodeKeyring([entry], edition)
    expect(await decodeKeyringWithKey(ring, key)).toEqual({ ok: true, entries: [entry] })
    const restored = structuredClone(key)
    expect(isEditionKey(restored)).toBe(true)
    expect(await decodeKeyringWithKey(ring, restored)).toEqual({ ok: true, entries: [entry] })
    const wrongKey = await importAesGcmKey(entry.key, ['encrypt', 'decrypt'])
    expect(await decodeKeyringWithKey(ring, wrongKey)).toEqual({ ok: false, error: 'auth-failed' })
  })

  it('rejects truncated, extended and altered keyrings with the recovered key', async () => {
    const key = await unwrapActivationKey(canonical, bookId, fixture)
    if (!isEditionKey(key)) throw new Error('Expected an edition key')
    const chunkIdHash = await deriveChunkIdHash('sample')
    const ring = await encodeKeyring([{ chunkIdHash, contentVersion: 3, isPreview: true, key: edition }], edition)
    const altered = ring.slice()
    altered[KEYRING_NONCE_OFFSET] = (altered[KEYRING_NONCE_OFFSET] ?? 0) ^ 1
    for (const invalid of [ring.slice(0, -1), new Uint8Array([...ring, 0]), altered]) {
      expect(await decodeKeyringWithKey(invalid, key)).toEqual({ ok: false, error: 'auth-failed' })
    }
  })

  it('uses a fresh nonce and accepts exactly one complete record for the correct book and code', async () => {
    const first = await wrapActivationKey(grouped, bookId, edition)
    const next = await wrapActivationKey(canonical, bookId, edition)
    expect(ACTIVATION_FILE_BYTES).toBe(88)
    expect(first.byteLength).toBe(ACTIVATION_FILE_BYTES)
    const nonceEnd = KEYRING_NONCE_OFFSET + KEYRING_NONCE_SIZE
    expect(first.subarray(KEYRING_NONCE_OFFSET, nonceEnd)).not.toEqual(next.subarray(KEYRING_NONCE_OFFSET, nonceEnd))
    expect(isEditionKey(await unwrapActivationKey(canonical, bookId, first))).toBe(true)
    expect(await unwrapActivationKey(canonical, 'other', first)).toBeNull()
    expect(await unwrapActivationKey('a'.repeat(26), bookId, first)).toBeNull()
    expect(await unwrapActivationKey(canonical, bookId, first.slice(1))).toBeNull()
    expect(await unwrapActivationKey(canonical, bookId, new Uint8Array([...first, 0]))).toBeNull()
    for (let i = 0; i < first.length; i++) {
      const changed = first.slice()
      changed[i] = (first[i] ?? 0) ^ 1
      expect(await unwrapActivationKey(canonical, bookId, changed)).toBeNull()
    }
  })

  it('rejects authenticated records with another purpose, version or flags', async () => {
    const wrap = await deriveActivationWrapKey(new TextEncoder().encode('foobarfoobarfoob'), bookId)
    const chunkIdHash = await deriveChunkIdHash('gbe:activation:v1')
    const entry = { chunkIdHash, contentVersion: 1, isPreview: false, key: edition }
    for (const fields of [{ chunkIdHash: await deriveChunkIdHash('sample') }, { contentVersion: 2 }, { isPreview: true }]) {
      const bytes = await encodeKeyring([{ ...entry, ...fields }], wrap)
      expect(await unwrapActivationKey(grouped, bookId, bytes)).toBeNull()
    }
    const unknownFlags = fromHex(
      '424b5231010100101112131415161718191a1b9d564b764e7749924d45d750175db802067bab67c42d81225b2aba0' +
      '556049c912c7756ec2487bdb03c2574efc3d22eaf9bca9a0ad5a86140f760f8073dfd33a1ef9e9e299a',
    )
    expect(await decodeKeyring(unknownFlags, wrap)).toEqual({ ok: false, error: 'invalid-payload' })
    expect(await unwrapActivationKey(grouped, bookId, unknownFlags)).toBeNull()
  })

  it('keeps strict EK and wrapping key requirements', async () => {
    const short = new Uint8Array(16)
    await expect(deriveWrapKey(short, bookId, 'wrap')).rejects.toThrow()
    await expect(deriveActivationWrapKey(edition, bookId)).rejects.toThrow()
    await expect(wrapActivationKey(canonical, bookId, short)).rejects.toThrow()
    await expect(wrapActivationKey(canonical, ' ', edition)).rejects.toThrow()
    expect(await unwrapActivationKey(canonical, '', fixture)).toBeNull()
    const ring = await encodeKeyring([], edition)
    const extractable = await crypto.subtle.importKey('raw', edition, 'AES-GCM', true, ['encrypt', 'decrypt'])
    for (const key of [extractable, await importAesGcmKey(edition, ['decrypt']),
      await importAesGcmKey(edition, ['encrypt', 'decrypt', 'wrapKey']),
      await crypto.subtle.importKey('raw', short, 'AES-GCM', false, ['encrypt', 'decrypt']),
      await crypto.subtle.importKey('raw', edition, 'AES-CBC', false, ['encrypt', 'decrypt'])]) {
      expect(isEditionKey(key)).toBe(false)
      expect(await decodeKeyringWithKey(ring, key)).toEqual({ ok: false, error: 'auth-failed' })
    }
  })
})
