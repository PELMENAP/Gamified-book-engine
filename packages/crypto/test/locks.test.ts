import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createKnowledgeLock, importAesGcmKey, isKnowledgeLock, isLockContext, isWrappedLockCek,
  KEY_SIZE_BYTES, KNOWLEDGE_LOCK_FORMAT, MAX_LOCK_ANSWERS, MAX_LOCK_ANSWER_LENGTH,
  MAX_LOCK_ITERATIONS, normalizeLockAnswer, toHex, unlockKnowledgeLock, unwrapOpenedLock, wrapOpenedLock,
} from '../src/index.ts'

const context = { bookId: 'fixture', lockId: 'gate', contentVersion: 3 }
const cek = new Uint8Array(KEY_SIZE_BYTES).fill(7)
const edition = new Uint8Array(KEY_SIZE_BYTES).fill(5)
const answerCopy = '1.000102030405060708090a0b.' +
  '8c765e9a5f1bdece2071dfe9034b9f7a1b2b27788da528ce9929dfd97b5693771615108af181020493a99e81f0541507'
const savedCopy = '1.000102030405060708090a0b.' +
  'dda981ae49406b9785a436f0d090d57505d247305199a5887e8038682888e08d36ebb88707d1bf5c1f0ac3ffd0b31afd'
const vector = { format: 1, iterations: 29, copies: [answerCopy] }
const mismatches = [{ bookId: 'other' }, { lockId: 'other' }, { contentVersion: 4 }]
const invalidContexts = [
  { bookId: ' ' }, { lockId: '' }, { lockId: 'x'.repeat(257) }, { bookId: '\ud800' },
  { contentVersion: 0 }, { contentVersion: 1.5 }, { contentVersion: 0x100000000 },
]
const invalidCopies = [
  '', '2' + answerCopy.slice(1), answerCopy.toUpperCase(), answerCopy.slice(0, -1), answerCopy + '0',
  answerCopy.replace('.', ':'), answerCopy.replace('a', 'g'), '0'.repeat(4096),
]

afterEach(() => {
  vi.restoreAllMocks()
})

describe('knowledge locks', () => {
  it('opens the fixed PBKDF2 and edition key vectors', async () => {
    expect(KNOWLEDGE_LOCK_FORMAT).toBe(1)
    const ek = await importAesGcmKey(edition, ['encrypt', 'decrypt'])
    expect(await unlockKnowledgeLock(context, vector, 'Сирень')).toEqual(cek)
    expect(await unwrapOpenedLock(context, savedCopy, ek)).toEqual(cek)
  })

  it('uses one derivation per reader attempt across all variants', async () => {
    const record = await createKnowledgeLock(context, ['сирень', 'куст сирени'], cek, 13)
    expect(isKnowledgeLock(record)).toBe(true)
    expect(record.copies).toHaveLength(2)
    expect(new Set(record.copies.map(copy => copy.split('.')[1])).size).toBe(2)
    expect(JSON.stringify(record)).not.toContain('сирен')
    expect(JSON.stringify(record)).not.toContain(toHex(cek))
    const derive = vi.spyOn(crypto.subtle, 'deriveKey')
    for (const answer of ['Сирень', 'куст сирени', 'КУСТ  СИРЕНИ!']) {
      expect(await unlockKnowledgeLock(context, record, answer)).toEqual(cek)
    }
    expect(await unlockKnowledgeLock(context, record, 'тюльпан')).toBeNull()
    expect(derive).toHaveBeenCalledTimes(4)
    expect(normalizeLockAnswer('  Е\u0308лка! ')).toBe('елка')
  })

  it('snapshots each scope, answer list, content key and record before asynchronous work', async () => {
    const scope = { ...context }
    const raw = cek.slice()
    const variants = ['сирень', 'куст сирени']
    const pending = createKnowledgeLock(scope, variants, raw, 3)
    variants.length = 0
    raw.fill(0)
    scope.lockId = 'changed'
    const record = await pending
    expect(await unlockKnowledgeLock(context, record, 'сирень')).toEqual(cek)
    const next = { ...context }
    const opened = unlockKnowledgeLock(next, record, 'куст сирени')
    next.contentVersion++
    record.copies.length = 0
    expect(await opened).toEqual(cek)
  })

  it('rejects invalid data before key derivation', async () => {
    const derive = vi.spyOn(crypto.subtle, 'deriveKey')
    for (const iterations of [0, -1, 1.2, NaN, Infinity, MAX_LOCK_ITERATIONS + 1]) {
      expect(await unlockKnowledgeLock(context, { ...vector, iterations }, 'сирень')).toBeNull()
      await expect(createKnowledgeLock(context, ['сирень'], cek, iterations)).rejects.toThrow()
    }
    for (const fields of invalidContexts) {
      const scope = { ...context, ...fields }
      expect(isLockContext(scope)).toBe(false)
      expect(await unlockKnowledgeLock(scope, vector, 'сирень')).toBeNull()
      await expect(createKnowledgeLock(scope, ['сирень'], cek, 1)).rejects.toThrow()
    }
    for (const answer of ['', '!!!', '\ud800', 'я'.repeat(MAX_LOCK_ANSWER_LENGTH + 1), 'Ⅷ'.repeat(100)]) {
      expect(await unlockKnowledgeLock(context, vector, answer)).toBeNull()
      await expect(createKnowledgeLock(context, ['сирень', answer], cek, 1)).rejects.toThrow('Invalid lock answer')
    }
    const tooMany = Array<string>(MAX_LOCK_ANSWERS + 1)
    await expect(createKnowledgeLock(context, tooMany.fill('сирень'), cek, 1)).rejects.toThrow()
    await expect(createKnowledgeLock(context, [], cek, 1)).rejects.toThrow()
    await expect(createKnowledgeLock(context, ['сирень'], cek.slice(1), 1)).rejects.toThrow()
    for (const record of [
      null, [], {}, { ...vector, answer: 'сирень' }, { ...vector, format: 2 },
      { ...vector, copies: [] }, { ...vector, copies: new Array<string>(2) }, { ...vector, iterations: '29' },
      { ...vector, copies: tooMany.fill(answerCopy) }, { ...vector, copies: [null] },
      ...invalidCopies.map(copy => ({ ...vector, copies: [answerCopy, copy] })),
    ]) {
      expect(isKnowledgeLock(record)).toBe(false)
      expect(await unlockKnowledgeLock(context, record, 'сирень')).toBeNull()
    }
    expect(derive).not.toHaveBeenCalled()
  })

  it('authenticates version, scope, copy count, ordinal and ciphertext', async () => {
    for (const fields of mismatches) {
      expect(await unlockKnowledgeLock({ ...context, ...fields }, vector, 'сирень')).toBeNull()
    }
    for (const changed of [answerCopy.replace('0001', '0101'), answerCopy.slice(0, -1) + '8']) {
      expect(await unlockKnowledgeLock(context, { ...vector, copies: [changed] }, 'сирень')).toBeNull()
    }
    expect(await unlockKnowledgeLock(context, { ...vector, iterations: 30 }, 'сирень')).toBeNull()
    const lock = await createKnowledgeLock(context, ['сирень', 'куст сирени'], cek, 1)
    expect(await unlockKnowledgeLock(context, { ...lock, copies: lock.copies.slice(0, 1) }, 'сирень')).toBeNull()
    expect(await unlockKnowledgeLock(context, { ...lock, copies: lock.copies.reverse() }, 'сирень')).toBeNull()
    const sameSalt = await createKnowledgeLock({ ...context, bookId: 'a|b', lockId: 'c' }, ['сирень'], cek, 1)
    expect(await unlockKnowledgeLock({ ...context, bookId: 'a', lockId: 'b|c' }, sameSalt, 'сирень')).toBeNull()
  })
})

describe('opened locks', () => {
  it('restores a wrapped key using the same non-extractable edition key without rechecking the answer', async () => {
    const ek = await importAesGcmKey(edition, ['encrypt', 'decrypt'])
    const wrapped = await wrapOpenedLock(context, cek, ek)
    expect(isWrappedLockCek(wrapped)).toBe(true)
    expect(wrapped).not.toContain(toHex(cek))
    expect(await wrapOpenedLock(context, cek, ek)).not.toBe(wrapped)
    const derive = vi.spyOn(crypto.subtle, 'deriveKey')
    expect(await unwrapOpenedLock(context, wrapped, structuredClone(ek))).toEqual(cek)
    expect(derive).not.toHaveBeenCalled()
  })

  it('rejects malformed, modified, misbound and extractable-key saves', async () => {
    const ek = await importAesGcmKey(edition, ['encrypt', 'decrypt'])
    const other = await importAesGcmKey(cek, ['encrypt', 'decrypt'])
    const exposed = await crypto.subtle.importKey('raw', edition, 'AES-GCM', true, ['encrypt', 'decrypt'])
    for (const fields of [...invalidContexts, ...mismatches]) {
      expect(await unwrapOpenedLock({ ...context, ...fields }, savedCopy, ek)).toBeNull()
    }
    for (const copy of [...invalidCopies, savedCopy.slice(0, -1) + 'f', savedCopy.replace('0001', '0101')]) {
      expect(await unwrapOpenedLock(context, copy, ek)).toBeNull()
    }
    expect(await unwrapOpenedLock(context, savedCopy, other)).toBeNull()
    expect(await unwrapOpenedLock(context, savedCopy, exposed)).toBeNull()
    await expect(wrapOpenedLock(context, cek, exposed)).rejects.toThrow()
    await expect(wrapOpenedLock(context, cek.slice(1), ek)).rejects.toThrow()
  })
})
