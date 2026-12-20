import { fromHex, toHex } from './hex.ts'
import { generateRandomNonce, isEditionKey, KEY_SIZE_BYTES, toArrayBufferBytes } from './keys.ts'
import { normalizeAnswer } from './normalize.ts'
import { PACK_GCM_TAG_SIZE, PACK_NONCE_SIZE } from './pack-layout.ts'

export const KNOWLEDGE_LOCK_FORMAT = 1
export const MAX_LOCK_ITERATIONS = 5_000_000
export const MAX_LOCK_ANSWERS = 16
export const MAX_LOCK_ANSWER_LENGTH = 256

const MAX_ID_LENGTH = 256
const UTF8 = new TextEncoder()
const NONCE_HEX_LENGTH = PACK_NONCE_SIZE * 2
const SEALED_HEX_LENGTH = (KEY_SIZE_BYTES + PACK_GCM_TAG_SIZE) * 2
const ENVELOPE_LENGTH = String(KNOWLEDGE_LOCK_FORMAT).length + NONCE_HEX_LENGTH + SEALED_HEX_LENGTH + 2

export interface LockContext {
  bookId: string
  lockId: string
  contentVersion: number
}

export interface KnowledgeLock {
  format: typeof KNOWLEDGE_LOCK_FORMAT
  iterations: number
  copies: string[]
}

function isText(value: unknown, limit: number): value is string {
  return typeof value === 'string' && value.length <= limit && value.trim().length > 0 && !/[\uD800-\uDFFF]/u.test(value)
}

export function isLockContext(context: unknown): context is LockContext {
  if (!context || typeof context !== 'object' || Array.isArray(context)) return false
  const { bookId, lockId, contentVersion } = context as Record<string, unknown>
  return isText(bookId, MAX_ID_LENGTH) && isText(lockId, MAX_ID_LENGTH) && typeof contentVersion === 'number' &&
    Number.isInteger(contentVersion) && contentVersion >= 1 && contentVersion <= 0xffffffff
}

export function normalizeLockAnswer(answer: unknown): string | null {
  if (!isText(answer, MAX_LOCK_ANSWER_LENGTH)) return null
  const text = normalizeAnswer(answer)
  return text.length > 0 && text.length <= MAX_LOCK_ANSWER_LENGTH ? text : null
}

function isIterations(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= MAX_LOCK_ITERATIONS
}

export function isWrappedLockCek(value: unknown): value is string {
  if (typeof value !== 'string' || value.length !== ENVELOPE_LENGTH) return false
  const [version, nonce, sealed] = value.split('.')
  return version === String(KNOWLEDGE_LOCK_FORMAT) && nonce?.length === NONCE_HEX_LENGTH &&
    sealed?.length === SEALED_HEX_LENGTH && /^[0-9a-f]+$/.test(nonce) && /^[0-9a-f]+$/.test(sealed)
}

export function isKnowledgeLock(value: unknown): value is KnowledgeLock {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 3 ||
    !Object.hasOwn(value, 'format') || !Object.hasOwn(value, 'iterations') || !Object.hasOwn(value, 'copies')) return false
  const { format, iterations, copies } = value as Record<string, unknown>
  if (format !== KNOWLEDGE_LOCK_FORMAT || !isIterations(iterations) || !Array.isArray(copies) ||
    copies.length < 1 || copies.length > MAX_LOCK_ANSWERS) return false
  for (const copy of copies) if (!isWrappedLockCek(copy)) return false
  return true
}

function snapshot({ bookId, lockId, contentVersion }: LockContext): LockContext {
  return { bookId, lockId, contentVersion }
}

function binding(context: LockContext, purpose: 'answer' | 'opened', ...parameters: number[]) {
  return UTF8.encode(JSON.stringify([
    'gbe:lock', KNOWLEDGE_LOCK_FORMAT, purpose, context.bookId, context.lockId, context.contentVersion, ...parameters,
  ]))
}

async function answerKey(context: LockContext, answer: string, iterations: number, usage: 'encrypt' | 'decrypt') {
  const salt = UTF8.encode(context.bookId + '|' + context.lockId)
  const base = await crypto.subtle.importKey('raw', UTF8.encode(answer), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    base, { name: 'AES-GCM', length: KEY_SIZE_BYTES * 8 }, false, [usage],
  )
}

async function seal(cek: Uint8Array<ArrayBuffer>, key: CryptoKey, additionalData: Uint8Array<ArrayBuffer>): Promise<string> {
  const iv = generateRandomNonce()
  const bytes = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData, tagLength: PACK_GCM_TAG_SIZE * 8 }, key, cek,
  )
  return [KNOWLEDGE_LOCK_FORMAT, toHex(iv), toHex(new Uint8Array(bytes))].join('.')
}

async function open(envelope: string, key: CryptoKey, additionalData: Uint8Array<ArrayBuffer>) {
  const [, nonce, sealed] = envelope.split('.')
  if (!nonce || !sealed) return null
  try {
    const iv = toArrayBufferBytes(fromHex(nonce))
    const bytes = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData, tagLength: PACK_GCM_TAG_SIZE * 8 },
      key, toArrayBufferBytes(fromHex(sealed)),
    )
    return new Uint8Array(bytes)
  } catch {
    return null
  }
}

export async function createKnowledgeLock(
  context: LockContext,
  answers: readonly string[],
  cek: Uint8Array,
  iterations: number,
): Promise<KnowledgeLock> {
  if (!isLockContext(context) || !isIterations(iterations) || !(cek instanceof Uint8Array) ||
    cek.byteLength !== KEY_SIZE_BYTES || !Array.isArray(answers) || answers.length < 1 ||
    answers.length > MAX_LOCK_ANSWERS) throw new RangeError('Invalid lock parameters')
  const variants: string[] = []
  for (const answer of answers) {
    const text = normalizeLockAnswer(answer)
    if (!text) throw new RangeError('Invalid lock answer')
    variants.push(text)
  }
  const copies: string[] = []
  const scope = snapshot(context)
  const raw = toArrayBufferBytes(cek)
  try {
    for (const variant of variants) {
      const key = await answerKey(scope, variant, iterations, 'encrypt')
      copies.push(await seal(raw, key, binding(scope, 'answer', iterations, variants.length, copies.length)))
    }
    return { format: KNOWLEDGE_LOCK_FORMAT, iterations, copies }
  } finally {
    raw.fill(0)
  }
}

export async function unlockKnowledgeLock(
  context: LockContext,
  record: unknown,
  answer: string,
): Promise<Uint8Array<ArrayBuffer> | null> {
  if (!isLockContext(context) || !isKnowledgeLock(record)) return null
  const text = normalizeLockAnswer(answer)
  if (!text) return null
  const { iterations } = record
  const copies = record.copies.slice()
  const scope = snapshot(context)
  const key = await answerKey(scope, text, iterations, 'decrypt')
  for (const [index, copy] of copies.entries()) {
    const cek = await open(copy, key, binding(scope, 'answer', iterations, copies.length, index))
    if (cek) return cek
  }
  return null
}

export async function wrapOpenedLock(context: LockContext, cek: Uint8Array, ek: CryptoKey): Promise<string> {
  if (!isLockContext(context) || !isEditionKey(ek) || !(cek instanceof Uint8Array) ||
    cek.byteLength !== KEY_SIZE_BYTES) throw new RangeError('Invalid opened lock parameters')
  const raw = toArrayBufferBytes(cek)
  try {
    return await seal(raw, ek, binding(context, 'opened'))
  } finally {
    raw.fill(0)
  }
}

export async function unwrapOpenedLock(
  context: LockContext,
  wrappedCek: string,
  ek: CryptoKey,
): Promise<Uint8Array<ArrayBuffer> | null> {
  if (!isLockContext(context) || !isEditionKey(ek) || !isWrappedLockCek(wrappedCek)) return null
  return open(wrappedCek, ek, binding(context, 'opened'))
}
