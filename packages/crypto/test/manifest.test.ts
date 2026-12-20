import { MANIFEST_FORMAT, type Manifest, type PackEntry, type SignedManifest } from '@gbe/format'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import {
  constantTimeEqual,
  exportSigningPublicKeyJwk,
  fromHex,
  importSigningPublicKeyJwk,
  sha256Bytes,
  sha256Hex,
  signManifest,
  toHex,
  verifyPackDigest,
  verifySignedManifest,
} from '../src/index.ts'

const UTF8 = new TextEncoder()
const keyId = 'test'
const pack: PackEntry = { file: 'p.bin', kind: 'chapter', size: 3, sha256: 'ab'.repeat(32) }
const asset = { file: 'a.png', size: 0, sha256: 'cd'.repeat(32) }
const manifest: Manifest = {
  format: MANIFEST_FORMAT,
  bookId: 'тест-1',
  contentVersion: 2,
  minRuntime: '1.0',
  packs: [pack],
  assets: [asset],
}

function generateKeys(namedCurve = 'P-256'): Promise<CryptoKeyPair> {
  return crypto.subtle.generateKey({ name: 'ECDSA', namedCurve }, false, ['sign', 'verify'])
}

let keys: CryptoKeyPair
let signed: SignedManifest
const trusted = new Map<string, CryptoKey>()

beforeAll(async () => {
  keys = await generateKeys()
  trusted.set(keyId, keys.publicKey)
  signed = await signManifest(manifest, keys.privateKey, keyId)
})

async function signRaw(text: string): Promise<SignedManifest> {
  const bytes = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, keys.privateKey, UTF8.encode(text))
  return { manifest: text, signature: toHex(new Uint8Array(bytes)), keyId }
}

describe('manifest signing', () => {
  it('round-trips an exact document with a public JWK and inclusive limits', async () => {
    const jwk = await exportSigningPublicKeyJwk(keys.publicKey)
    expect(jwk).toMatchObject({ kty: 'EC', crv: 'P-256' })
    expect(jwk).not.toHaveProperty('d')
    const publicKey = await importSigningPublicKeyJwk(jwk)
    expect(publicKey.usages).toEqual(['verify'])
    expect(signed.signature).toMatch(/^[a-f0-9]{128}$/)
    expect(await verifySignedManifest(signed, new Map([[keyId, publicKey]]), {
      expectedBookId: manifest.bookId,
      minContentVersion: manifest.contentVersion,
      maxBytes: UTF8.encode(signed.manifest).length,
    })).toEqual({ ok: true, manifest })
  })

  it('fixes field order at all levels and preserves array order', async () => {
    const { format, bookId, contentVersion, minRuntime } = manifest
    const { file, kind, size, sha256 } = pack
    const second = { ...pack, file: 'b.bin' }
    const result = await signManifest({
      assets: [{ sha256: asset.sha256, size: asset.size, file: asset.file }],
      packs: [{ size, sha256, kind, file }, second],
      minRuntime, contentVersion, bookId, format,
    }, keys.privateKey, keyId)
    expect(result.manifest).toBe(JSON.stringify({ ...manifest, packs: [pack, second] }))
  })

  it('verifies raw bytes even when spacing differs from signer output', async () => {
    const spaced = await signRaw(JSON.stringify(manifest, null, 2))
    expect(await verifySignedManifest(spaced, trusted)).toEqual({ ok: true, manifest })
  })

  it('rejects private keys in the public interface and refuses other curves', async () => {
    await expect(exportSigningPublicKeyJwk(keys.privateKey)).rejects.toThrow()
    await expect(importSigningPublicKeyJwk({ d: '' })).rejects.toThrow()
    const other = await generateKeys('P-384')
    await expect(signManifest(manifest, other.privateKey, keyId)).rejects.toThrow()
    await expect(exportSigningPublicKeyJwk(other.publicKey)).rejects.toThrow()
    expect(await verifySignedManifest(signed, new Map([[keyId, other.publicKey]])))
      .toEqual({ ok: false, error: 'bad-signature' })
  })

  it('stops signing invalid inputs', async () => {
    await expect(signManifest(manifest, keys.privateKey, ' ')).rejects.toThrow()
    await expect(signManifest({ ...manifest, assets: [{ ...asset, file: '../a' }] }, keys.privateKey, keyId))
      .rejects.toThrow('invalid-file')
    await expect(signManifest({ ...manifest, bookId: 'я'.repeat(256 * 1024) }, keys.privateKey, keyId))
      .rejects.toThrow('oversize')
  })
})

describe('envelope and signature before parsing', () => {
  it('rejects malformed envelopes', async () => {
    for (const raw of [null, [], {}, { ...signed, keyId: ' ' }, { ...signed, manifest: 1 }, { ...signed, extra: 1 }]) {
      expect(await verifySignedManifest(raw, trusted)).toEqual({ ok: false, error: 'invalid-envelope' })
    }
  })

  it.each(['', '01'.repeat(63), '01'.repeat(65), 'A'.repeat(128), 'g'.repeat(128), 123])(
    'rejects invalid signature encoding %#',
    async signature => {
      expect(await verifySignedManifest({ ...signed, signature }, trusted))
        .toEqual({ ok: false, error: 'invalid-signature' })
    },
  )

  it('rejects oversized UTF-8 before verification and parsing', async () => {
    const verify = vi.spyOn(crypto.subtle, 'verify')
    try {
      const result = await verifySignedManifest(signed, trusted, { maxBytes: signed.manifest.length })
      expect(result).toEqual({ ok: false, error: 'oversize' })
      expect(await verifySignedManifest({ ...signed, manifest: '!'.repeat(512 * 1024 + 1) }, trusted))
        .toEqual({ ok: false, error: 'oversize' })
      expect(verify).not.toHaveBeenCalled()
    } finally {
      verify.mockRestore()
    }
  })

  it('never parses either valid or broken JSON after one changed byte', async () => {
    for (const text of [signed.manifest.replace('тест-1', 'тест-2'), signed.manifest.replace('{', '!')]) {
      const parse = vi.spyOn(JSON, 'parse')
      try {
        const result = await verifySignedManifest({ ...signed, manifest: text }, trusted)
        expect(parse.mock.calls.some(([input]) => input === text)).toBe(false)
        expect(result).toEqual({ ok: false, error: 'bad-signature' })
      } finally {
        parse.mockRestore()
      }
    }
  })

  it('parses only the string whose bytes were verified', async () => {
    const envelope = { ...signed }
    const verifying = verifySignedManifest(envelope, trusted)
    envelope.manifest = JSON.stringify({ ...manifest, contentVersion: 3 })
    expect(await verifying).toEqual({ ok: true, manifest })
  })

  it('rejects a flipped signature byte', async () => {
    const bytes = fromHex(signed.signature)
    bytes[0] = (bytes[0] ?? 0) ^ 1
    expect(await verifySignedManifest({ ...signed, signature: toHex(bytes) }, trusted))
      .toEqual({ ok: false, error: 'bad-signature' })
  })

  it('distinguishes wrong and unknown keys', async () => {
    const wrong = new Map([[keyId, (await generateKeys()).publicKey]])
    expect(await verifySignedManifest(signed, wrong)).toEqual({ ok: false, error: 'bad-signature' })
    expect(await verifySignedManifest({ ...signed, keyId: 'missing' }, trusted))
      .toEqual({ ok: false, error: 'unknown-key' })
  })
})

describe('authenticated document validation', () => {
  it('reports signed malformed JSON and rejects ambiguous UTF-8 replacement', async () => {
    const replacement = await signRaw(signed.manifest.replace('тест', '\uFFFD'))
    const surrogate = { ...replacement, manifest: replacement.manifest.replace('\uFFFD', '\uD800') }
    for (const raw of [await signRaw('{'), surrogate]) {
      expect(await verifySignedManifest(raw, trusted)).toEqual({ ok: false, error: 'invalid-json' })
    }
  })

  it('checks caller book and minimum version', async () => {
    expect(await verifySignedManifest(signed, trusted, { expectedBookId: 'other' }))
      .toEqual({ ok: false, error: 'book-mismatch' })
    expect(await verifySignedManifest(signed, trusted, { minContentVersion: 3 }))
      .toEqual({ ok: false, error: 'downgrade' })
  })

  it.each([
    [{ format: MANIFEST_FORMAT + 1 }, 'unsupported-format'],
    [{ bookId: '' }, 'invalid-manifest'],
    [{ bookId: 1 }, 'invalid-manifest'],
    [{ minRuntime: ' ' }, 'invalid-manifest'],
    [{ contentVersion: 0 }, 'invalid-manifest'],
    [{ contentVersion: 1.5 }, 'invalid-manifest'],
    [{ contentVersion: Number.MAX_SAFE_INTEGER + 1 }, 'invalid-manifest'],
    [{ extra: true }, 'invalid-manifest'],
    [{ packs: null }, 'invalid-manifest'],
    [{ assets: undefined }, 'invalid-manifest'],
    [{ packs: [{ ...pack, kind: 'other' }] }, 'invalid-manifest'],
    [{ packs: [asset] }, 'invalid-manifest'],
    [{ assets: [pack] }, 'invalid-manifest'],
    [{ packs: [{ ...pack, size: -1 }] }, 'invalid-manifest'],
    [{ assets: [{ ...asset, size: 1.2 }] }, 'invalid-manifest'],
    [{ assets: [{ ...asset, sha256: 'AA'.repeat(32) }] }, 'invalid-hash'],
    [{ packs: [{ ...pack, sha256: 'aa' }] }, 'invalid-hash'],
    [{ packs: [pack, pack] }, 'duplicate-file'],
    [{ assets: [asset, asset] }, 'duplicate-file'],
    [{ assets: [{ ...asset, file: pack.file }] }, 'duplicate-file'],
  ] as const)('rejects signed schema violation %#', async (changes, error) => {
    const raw = await signRaw(JSON.stringify({ ...manifest, ...changes }))
    expect(await verifySignedManifest(raw, trusted)).toEqual({ ok: false, error })
  })

  it.each(['packs', 'assets'])('bounds the %s array', async field => {
    const entries = Array.from({ length: 2049 }, (_, i) => ({ ...(field === 'packs' ? pack : asset), file: String(i) }))
    const raw = await signRaw(JSON.stringify({ ...manifest, [field]: entries }))
    expect(await verifySignedManifest(raw, trusted)).toEqual({ ok: false, error: 'invalid-manifest' })
  })

  it.each(['', '../x.bin', '/abs.bin', 'a/b', 'a\\b', 'C:x', 'C:\\x', '..', 'a..b', '%2e%2e', 'a?b', 'a#b', 'x\0'])(
    'rejects unsafe file %#',
    async file => {
      const raw = await signRaw(JSON.stringify({ ...manifest, packs: [{ ...pack, file }] }))
      expect(await verifySignedManifest(raw, trusted)).toEqual({ ok: false, error: 'invalid-file' })
    },
  )
})

describe('pack and asset integrity', () => {
  const bytes = UTF8.encode('!abc!').subarray(1, 4)
  const sha256 = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
  const entry = { ...pack, sha256 }

  it('hashes the exact view and accepts matching pack and empty asset bytes', async () => {
    expect(await sha256Bytes(bytes)).toEqual(fromHex(sha256))
    expect(await sha256Hex(bytes)).toBe(sha256)
    expect(await verifyPackDigest(bytes, entry)).toEqual({ ok: true })
    const empty = new Uint8Array()
    expect(await verifyPackDigest(empty, { ...asset, sha256: await sha256Hex(empty) })).toEqual({ ok: true })
  })

  it('detects a changed byte, truncation and appended bytes', async () => {
    expect(await verifyPackDigest(UTF8.encode('abd'), entry)).toEqual({ ok: false, error: 'bad-sha256' })
    for (const changed of [bytes.subarray(1), UTF8.encode('abcd')]) {
      expect(await verifyPackDigest(changed, entry)).toEqual({ ok: false, error: 'size-mismatch' })
    }
  })

  it.each(['', 'ab', 'xx'.repeat(32), sha256.toUpperCase()])('rejects invalid hash %#', async hash => {
    expect(await verifyPackDigest(bytes, { ...entry, sha256: hash })).toEqual({ ok: false, error: 'invalid-hash' })
  })

  it('compares equal lengths including first and last bytes', () => {
    expect(constantTimeEqual(bytes, bytes.slice())).toBe(true)
    expect(constantTimeEqual(bytes, bytes.subarray(1))).toBe(false)
    expect(constantTimeEqual(bytes, UTF8.encode('xbc'))).toBe(false)
    expect(constantTimeEqual(bytes, UTF8.encode('abx'))).toBe(false)
  })
})
