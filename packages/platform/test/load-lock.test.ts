import { IDBFactory } from 'fake-indexeddb'
import { describe, expect, it, vi } from 'vitest'
import {
  createKnowledgeLock, derivePackFilename, encryptPack, importAesGcmKey, KEY_SIZE_BYTES,
  sha256Hex, signManifest, toHex, unwrapOpenedLock, verifySignedManifest, wrapOpenedLock,
} from '@gbe/crypto'
import { MANIFEST_FORMAT, SAVE_SCHEMA_VERSION, type Manifest, type SaveFile } from '@gbe/format'
import {
  createIndexedDbKeyPort, createIndexedDbStorage, exportSaveJson, isLockReferences, loadLock,
  type LockReference,
} from '../src/index.ts'

const bookId = 'test-book'
const contentVersion = 2
const lockId = 'gate'
const context = { bookId, contentVersion, lockId }
const chunkId = `lock:${lockId}`
const answers = ['сирень', 'куст сирени']
const text = 'За дверью шёл дождь.'
const plaintext = new TextEncoder().encode(JSON.stringify({ blocks: [{ id: 'm01a', text }] }))

function randomKey() {
  return crypto.getRandomValues(new Uint8Array(KEY_SIZE_BYTES))
}

function emptySave(): SaveFile {
  return {
    schemaVersion: SAVE_SCHEMA_VERSION, bookId, contentVersion, runN: 1,
    cardsByPart: {}, laws: {}, facts: {}, position: null, highlights: [], locks: [], chapters: [],
    settings: {
      pacing: 'authored', layout: 'pages', fontScale: 1, lineHeight: 1.5, font: 'default', theme: 'system',
      contrast: 'normal', sound: false, log: false, locale: 'ru',
    },
    lastOpenedAt: 0,
  }
}

async function verifiedManifest(file: string, pack: Uint8Array, kind: 'lock' | 'chapter' = 'lock'): Promise<Manifest> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify'])
  const signed = await signManifest({
    format: MANIFEST_FORMAT, bookId, contentVersion, minRuntime: '1', assets: [],
    packs: [{ file, kind, size: pack.length, sha256: await sha256Hex(pack) }],
  }, pair.privateKey, 'test')
  const result = await verifySignedManifest(signed, new Map([['test', pair.publicKey]]))
  if (!result.ok) throw new Error(result.error)
  return result.manifest
}

async function fixture() {
  const indexedDB = new IDBFactory()
  const keys = createIndexedDbKeyPort({ indexedDB, bookId, edition: 'full' })
  const ek = await importAesGcmKey(randomKey(), ['encrypt', 'decrypt'])
  await keys.storeEditionKey(ek)
  const cek = randomKey()
  const pack = await encryptPack(plaintext, { cek, chunkId, contentVersion })
  const file = await derivePackFilename(randomKey(), chunkId)
  const record = await createKnowledgeLock(context, answers, cek, 10)
  const reference: LockReference = { lockId, file, hint: 'gate-hint', blockId: 'm01a', record }
  const manifest = await verifiedManifest(file, pack)
  const packs = { getPack: vi.fn(async () => pack) }
  const options = { keys, packs, manifest, reference, save: emptySave() }
  return { indexedDB, ek, cek, pack, options }
}

describe('lock references in a decrypted deck', () => {
  it('requires bounded, exact fields and canonical opaque pack names', async () => {
    const { options: { reference } } = await fixture()
    expect(isLockReferences([reference])).toBe(true)
    for (const value of [null, reference, [], Array(2049), [null], [{}], [Array(1)]]) {
      expect(isLockReferences(value)).toBe(false)
    }
    for (const change of [
      { lockId: '' }, { lockId: 'x'.repeat(257) }, { hint: 'free text' }, { hint: null },
      { blockId: '00000' }, { blockId: 1234 }, { answers },
      { record: { ...reference.record, iterations: 0 } }, { record: { ...reference.record, answers } },
    ]) expect(isLockReferences([{ ...reference, ...change }])).toBe(false)
    for (const file of [
      '../' + reference.file, '/x.bin', 'x.bin', reference.file.toUpperCase(), reference.file + '?x',
      'a'.repeat(25) + 'b.bin', 'a'.repeat(26) + '.txt', 'a'.repeat(25) + '/.bin',
    ]) expect(isLockReferences([{ ...reference, file }])).toBe(false)
  })

  it('rejects repeated lock ids, block ids and files independently', async () => {
    const { options: { reference } } = await fixture()
    const other = { ...reference, file: await derivePackFilename(randomKey(), 'other'), lockId: 'other', blockId: 'm02b' }
    expect(isLockReferences([reference, other])).toBe(true)
    for (const field of ['lockId', 'blockId', 'file'] as const) {
      expect(isLockReferences([reference, { ...other, [field]: reference[field] }])).toBe(false)
    }
  })
})

describe('loading a knowledge lock', () => {
  it.each(['Сирень', 'куст сирени', 'КУСТ  СИРЕНИ!'])('opens a verified pack using %s', async answer => {
    const { options, cek, ek } = await fixture()
    const result = await loadLock({ ...options, answer })
    if (!result || !result.save.locks[0]) throw new Error('Missing opened lock')
    expect(result.plaintext).toEqual(plaintext)
    expect(options.packs.getPack).toHaveBeenCalledWith(options.reference.file)
    expect(options.save).toEqual(emptySave())
    const { wrappedCek } = result.save.locks[0]
    expect(await unwrapOpenedLock(context, wrappedCek, ek)).toEqual(cek)
    expect(result.save).toEqual({ ...emptySave(), locks: [{ lock: lockId, wrappedCek }] })
    const exported = exportSaveJson(result.save)
    for (const secret of [answer, ...answers, text, toHex(cek), await sha256Hex(new TextEncoder().encode(answer))]) {
      expect(exported).not.toContain(secret)
    }
  })

  it('restores from persisted keys and serialized save offline and rechecks the pack', async () => {
    const { options, indexedDB, pack } = await fixture()
    const first = await loadLock({ ...options, answer: 'сирень' })
    if (!first) throw new Error('Cannot open lock')
    const exported = exportSaveJson(first.save)
    await createIndexedDbStorage({ indexedDB }).writeSave(JSON.parse(exported))
    const save = await createIndexedDbStorage({ indexedDB }).loadSave(bookId)
    if (!save) throw new Error('Missing saved state')
    const keys = createIndexedDbKeyPort({ indexedDB, bookId, edition: 'full' })
    const restored = await loadLock({ ...options, save, keys })
    expect(restored?.plaintext).toEqual(plaintext)
    expect(restored?.save).toEqual(first.save)
    expect(options.packs.getPack).toHaveBeenCalledTimes(2)
    pack.fill(0)
    expect(await loadLock({ ...options, save, keys })).toBeNull()
    expect(exportSaveJson(save)).toBe(exported)
  })

  it('fails closed without an answer or on a wrong answer and never mutates the input', async () => {
    const { options } = await fixture()
    expect(await loadLock(options)).toBeNull()
    expect(await loadLock({ ...options, answer: 'роза' })).toBeNull()
    expect(options.save).toEqual(emptySave())
  })

  it('rejects incompatible save versions, books, duplicate locks and malformed wrappers', async () => {
    const { options, cek, ek } = await fixture()
    const item = { lock: lockId, wrappedCek: await wrapOpenedLock(context, cek, ek) }
    for (const change of [
      { schemaVersion: SAVE_SCHEMA_VERSION + 1 }, { bookId: 'other' }, { contentVersion: 1 },
      { locks: [item, item] }, { locks: [{ ...item, wrappedCek: 'invalid' }] },
      { locks: [{ ...item, answers }] },
    ]) {
      const save = { ...options.save, ...change }
      expect(await loadLock({ ...options, save, answer: 'сирень' })).toBeNull()
    }
    expect(options.packs.getPack).not.toHaveBeenCalled()
  })

  it('requires the current edition and lock context and replaces a stale wrapper only after a new answer', async () => {
    const { options, cek, ek } = await fixture()
    const another = await importAesGcmKey(randomKey(), ['encrypt', 'decrypt'])
    const other = { lock: 'other', wrappedCek: await wrapOpenedLock({ ...context, lockId: 'other' }, randomKey(), ek) }
    const valid = await wrapOpenedLock(context, cek, ek)
    for (const wrappedCek of [
      valid.slice(0, -1) + (valid.endsWith('0') ? '1' : '0'),
      await wrapOpenedLock({ ...context, contentVersion: 1 }, cek, ek),
      await wrapOpenedLock({ ...context, bookId: 'other' }, cek, ek),
      await wrapOpenedLock(context, cek, another),
      other.wrappedCek,
    ]) {
      const save = { ...options.save, locks: [other, { lock: lockId, wrappedCek }] }
      expect(await loadLock({ ...options, save })).toBeNull()
      expect(await loadLock({ ...options, save, answer: 'роза' })).toBeNull()
      const result = await loadLock({ ...options, save, answer: 'сирень' })
      if (!result) throw new Error('Cannot reopen lock')
      expect(result.save.locks).toEqual([other, { lock: lockId, wrappedCek: expect.any(String) }])
      expect((await loadLock({ ...options, save: result.save }))?.plaintext).toEqual(plaintext)
      expect(save.locks).toEqual([other, { lock: lockId, wrappedCek }])
    }
  })

  it('rejects a missing or non-lock entry before pack access', async () => {
    const { options, pack } = await fixture()
    for (const manifest of [
      await verifiedManifest(await derivePackFilename(randomKey(), 'other'), pack),
      await verifiedManifest(options.reference.file, pack, 'chapter'),
    ]) expect(await loadLock({ ...options, manifest, answer: 'сирень' })).toBeNull()
    expect(options.packs.getPack).not.toHaveBeenCalled()
  })

  it('rejects a different authenticated pack with the same key and length when the digest differs', async () => {
    const { options, cek, pack } = await fixture()
    const substitute = await encryptPack(plaintext, { cek, chunkId, contentVersion })
    expect(substitute.length).toBe(pack.length)
    for (const bytes of [substitute, pack.slice(1)]) {
      const packs = { getPack: async () => bytes }
      expect(await loadLock({ ...options, packs, answer: 'сирень' })).toBeNull()
    }
    expect(options.save).toEqual(emptySave())
  })

  it('pins the signed digest before passing control to the port', async () => {
    const { options, cek } = await fixture()
    const substitute = await encryptPack(plaintext, { cek, chunkId, contentVersion })
    const entry = options.manifest.packs[0]
    if (!entry) throw new Error('Missing manifest entry')
    const packs = {
      async getPack() {
        entry.sha256 = await sha256Hex(substitute)
        return substitute
      },
    }
    expect(await loadLock({ ...options, packs, answer: 'сирень' })).toBeNull()
  })

  it('keeps the validated save version and lock record throughout asynchronous loading', async () => {
    const { options, pack } = await fixture()
    const packs = {
      async getPack() {
        options.reference.record.copies.length = 0
        options.save.contentVersion++
        options.save.locks.push({ lock: 'other', wrappedCek: 'invalid' })
        return pack
      },
    }
    const result = await loadLock({ ...options, packs, answer: 'сирень' })
    expect(result?.save.contentVersion).toBe(contentVersion)
    expect(result?.save.locks).toEqual([{ lock: lockId, wrappedCek: expect.any(String) }])
  })

  it('rejects signed packs with a mismatched chunk, content version, CEK or authentication tag', async () => {
    const { options, cek, pack } = await fixture()
    pack[pack.length - 1] = (pack.at(-1) ?? 0) ^ 1
    for (const bytes of [
      await encryptPack(plaintext, { cek, chunkId: 'lock:other', contentVersion }),
      await encryptPack(plaintext, { cek, chunkId, contentVersion: 1 }),
      await encryptPack(plaintext, { cek: randomKey(), chunkId, contentVersion }),
      pack, new Uint8Array(),
    ]) {
      const manifest = await verifiedManifest(options.reference.file, bytes)
      const packs = { getPack: async () => bytes }
      expect(await loadLock({ ...options, manifest, packs, answer: 'сирень' })).toBeNull()
    }
    expect(options.save).toEqual(emptySave())
  })

  it('handles unavailable ports and invalid edition keys without disclosing errors', async () => {
    const { options } = await fixture()
    const fail = async () => { throw new Error(text) }
    const invalid = await importAesGcmKey(randomKey(), ['encrypt'])
    for (const loadEditionKey of [fail, async () => null, async () => invalid]) {
      const keys = { ...options.keys, loadEditionKey }
      expect(await loadLock({ ...options, keys, answer: 'сирень' })).toBeNull()
    }
    expect(options.packs.getPack).not.toHaveBeenCalled()
    expect(await loadLock({ ...options, packs: { getPack: fail }, answer: 'сирень' })).toBeNull()
    expect(options.save).toEqual(emptySave())
  })
})
