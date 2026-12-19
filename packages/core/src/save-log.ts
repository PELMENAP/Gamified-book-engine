import { BLOCK_ID_PATTERN } from '@gbe/format'
import type { BlockId, ChapterId, ChapterLog, ChapterLogRecord } from '@gbe/format'

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const BASE64_LOOKUP = new Int8Array(128).fill(-1)
for (let i = 0; i < BASE64_ALPHABET.length; i++) {
  BASE64_LOOKUP[BASE64_ALPHABET.charCodeAt(i)] = i
}

export interface DecodeChapterLogResult {
  log: ChapterLog | null
  error: string | null
}

export interface RemapChapterLogResult {
  record: ChapterLogRecord | null
  error: string | null
}

export function encodeBase64(bytes: Uint8Array): string {
  let out = ''
  const length = bytes.length
  let i = 0
  while (i + 2 < length) {
    const b0 = bytes[i] ?? 0
    const b1 = bytes[i + 1] ?? 0
    const b2 = bytes[i + 2] ?? 0
    const triplet = (b0 << 16) | (b1 << 8) | b2
    out +=
      BASE64_ALPHABET.charAt((triplet >> 18) & 63) +
      BASE64_ALPHABET.charAt((triplet >> 12) & 63) +
      BASE64_ALPHABET.charAt((triplet >> 6) & 63) +
      BASE64_ALPHABET.charAt(triplet & 63)
    i += 3
  }
  const rem = length - i
  if (rem === 1) {
    const b0 = bytes[i] ?? 0
    out += BASE64_ALPHABET.charAt((b0 >> 2) & 63) + BASE64_ALPHABET.charAt((b0 << 4) & 63) + '=='
  } else if (rem === 2) {
    const b0 = bytes[i] ?? 0
    const b1 = bytes[i + 1] ?? 0
    out +=
      BASE64_ALPHABET.charAt((b0 >> 2) & 63) +
      BASE64_ALPHABET.charAt(((b0 << 4) | (b1 >> 4)) & 63) +
      BASE64_ALPHABET.charAt((b1 << 2) & 63) +
      '='
  }
  return out
}

function decodeChar(ch: string): number {
  const code = ch.charCodeAt(0)
  if (code >= 128) return -1
  return BASE64_LOOKUP[code] ?? -1
}

export function decodeBase64(encoded: string): Uint8Array | null {
  const len = encoded.length
  if (len === 0) return new Uint8Array(0)
  if (len % 4 !== 0) return null

  let padding = 0
  if (encoded.charAt(len - 1) === '=') padding++
  if (encoded.charAt(len - 2) === '=') padding++
  if (padding === 2 && len < 4) return null

  const byteLen = (len / 4) * 3 - padding
  const out = new Uint8Array(byteLen)
  let outPos = 0

  for (let i = 0; i < len; i += 4) {
    const c0 = decodeChar(encoded.charAt(i))
    const c1 = decodeChar(encoded.charAt(i + 1))
    const isLast = i + 4 === len
    const ch2 = encoded.charAt(i + 2)
    const ch3 = encoded.charAt(i + 3)

    if (c0 < 0 || c1 < 0) return null
    if (ch2 === '=') {
      if (!isLast || ch3 !== '=') return null
      out[outPos++] = ((c0 << 2) | (c1 >> 4)) & 255
    } else {
      const c2 = decodeChar(ch2)
      if (c2 < 0) return null
      if (ch3 === '=') {
        if (!isLast) return null
        out[outPos++] = ((c0 << 2) | (c1 >> 4)) & 255
        out[outPos++] = ((c1 << 4) | (c2 >> 2)) & 255
      } else {
        const c3 = decodeChar(ch3)
        if (c3 < 0) return null
        out[outPos++] = ((c0 << 2) | (c1 >> 4)) & 255
        out[outPos++] = ((c1 << 4) | (c2 >> 2)) & 255
        out[outPos++] = ((c2 << 6) | c3) & 255
      }
    }
  }
  return out
}

function uint32ToLeBytes(values: Uint32Array): Uint8Array {
  const bytes = new Uint8Array(values.length * 4)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  for (let i = 0; i < values.length; i++) {
    view.setUint32(i * 4, values[i] ?? 0, true)
  }
  return bytes
}

function leBytesToUint32(bytes: Uint8Array): Uint32Array {
  const count = bytes.length / 4
  const out = new Uint32Array(count)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  for (let i = 0; i < count; i++) {
    out[i] = view.getUint32(i * 4, true)
  }
  return out
}

export function decodeChapterLog(record: ChapterLogRecord, validBlockCount?: number): DecodeChapterLogResult {
  const count = record.blocks.length
  if (validBlockCount !== undefined && count !== validBlockCount) {
    return { log: null, error: `chapter ${record.chapter} block count mismatch: expected ${validBlockCount}, got ${count}` }
  }
  for (let i = 0; i < count; i++) {
    const id = record.blocks[i]
    if (id === undefined || !BLOCK_ID_PATTERN.test(id)) {
      return { log: null, error: `chapter ${record.chapter} contains invalid block id "${String(id)}"` }
    }
  }

  const dwellBytes = decodeBase64(record.dwellMs)
  if (dwellBytes === null) return { log: null, error: `chapter ${record.chapter} has invalid dwellMs base64` }
  if (dwellBytes.length !== count * 4) {
    return { log: null, error: `chapter ${record.chapter} dwellMs byte length ${dwellBytes.length}, expected ${count * 4}` }
  }

  const visits = decodeBase64(record.visits)
  if (visits === null) return { log: null, error: `chapter ${record.chapter} has invalid visits base64` }
  if (visits.length !== count) {
    return { log: null, error: `chapter ${record.chapter} visits byte length ${visits.length}, expected ${count}` }
  }

  const flags = decodeBase64(record.flags)
  if (flags === null) return { log: null, error: `chapter ${record.chapter} has invalid flags base64` }
  if (flags.length !== count) {
    return { log: null, error: `chapter ${record.chapter} flags byte length ${flags.length}, expected ${count}` }
  }

  const decayStage = decodeBase64(record.decayStage)
  if (decayStage === null) return { log: null, error: `chapter ${record.chapter} has invalid decayStage base64` }
  if (decayStage.length !== count) {
    return { log: null, error: `chapter ${record.chapter} decayStage byte length ${decayStage.length}, expected ${count}` }
  }

  return {
    log: {
      dwellMs: leBytesToUint32(dwellBytes),
      visits,
      flags,
      decayStage,
    },
    error: null,
  }
}

export function encodeChapterLog(
  chapter: ChapterId,
  contentVersion: number,
  blocks: readonly BlockId[],
  log: ChapterLog,
): ChapterLogRecord {
  const count = blocks.length
  if (
    log.dwellMs.length !== count ||
    log.visits.length !== count ||
    log.flags.length !== count ||
    log.decayStage.length !== count
  ) {
    throw new Error(`chapter ${chapter} log arrays must match block count ${count}`)
  }
  return {
    chapter,
    contentVersion,
    blocks: blocks.slice(),
    dwellMs: encodeBase64(uint32ToLeBytes(log.dwellMs)),
    visits: encodeBase64(log.visits),
    flags: encodeBase64(log.flags),
    decayStage: encodeBase64(log.decayStage),
  }
}

export function remapChapterLog(
  record: ChapterLogRecord,
  nextBlocks: readonly BlockId[],
  tombstones: Iterable<BlockId> = [],
): RemapChapterLogResult {
  const decoded = decodeChapterLog(record)
  if (decoded.log === null) return { record: null, error: decoded.error }

  const banned = new Set<string>(tombstones)
  const oldIndex = new Map<string, number>()
  for (let i = 0; i < record.blocks.length; i++) {
    const id = record.blocks[i]
    if (id !== undefined && !banned.has(id) && !oldIndex.has(id)) oldIndex.set(id, i)
  }

  const nextLog: ChapterLog = {
    dwellMs: new Uint32Array(nextBlocks.length),
    visits: new Uint8Array(nextBlocks.length),
    flags: new Uint8Array(nextBlocks.length),
    decayStage: new Uint8Array(nextBlocks.length),
  }
  const survivingBlocks: BlockId[] = []
  let writeIdx = 0
  for (let i = 0; i < nextBlocks.length; i++) {
    const id = nextBlocks[i]
    if (id === undefined || banned.has(id)) continue
    survivingBlocks.push(id)
    const from = oldIndex.get(id)
    if (from !== undefined) {
      nextLog.dwellMs[writeIdx] = decoded.log.dwellMs[from] ?? 0
      nextLog.visits[writeIdx] = decoded.log.visits[from] ?? 0
      nextLog.flags[writeIdx] = decoded.log.flags[from] ?? 0
      nextLog.decayStage[writeIdx] = decoded.log.decayStage[from] ?? 0
    }
    writeIdx++
  }

  const trimmed: ChapterLog = {
    dwellMs: nextLog.dwellMs.subarray(0, writeIdx),
    visits: nextLog.visits.subarray(0, writeIdx),
    flags: nextLog.flags.subarray(0, writeIdx),
    decayStage: nextLog.decayStage.subarray(0, writeIdx),
  }
  return {
    record: encodeChapterLog(record.chapter, record.contentVersion, survivingBlocks, trimmed),
    error: null,
  }
}
