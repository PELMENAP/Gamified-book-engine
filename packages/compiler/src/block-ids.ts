import { randomBytes } from 'node:crypto'
import { BLOCK_ID_ALPHABET, BLOCK_ID_LENGTH, isBlockId } from '@gbe/format'
import type { Position } from './ast.ts'
import { formatPosition } from './errors.ts'
import type { ParseError } from './errors.ts'
import { lex } from './lexer.ts'
import type { Token } from './lexer.ts'
import { parseBmd } from './parser.ts'
import type { BlockIdRegistry, SourceFile } from './parser.ts'

export type BlockIdErrorCode =
  | 'missing-id'
  | 'duplicate-id'
  | 'malformed-id'
  | 'tombstoned-id'
  | 'id-position'
  | 'parse-error'

export interface BlockIdError {
  code: BlockIdErrorCode
  message: string
  pos: Position
}

export interface AssignedFile {
  file: string
  source: string
  changed: boolean
}

export interface AssignBlockIdsOptions {
  tombstones?: Iterable<string>
  previousIds?: Iterable<string>
  nextId?: () => string
}

export interface AssignBlockIdsResult {
  files: AssignedFile[]
  activeIds: string[]
  tombstones: string[]
  addedIds: string[]
  removedIds: string[]
  changed: boolean
  errors: BlockIdError[]
}

export interface ReleaseCheckResult {
  activeIds: string[]
  errors: BlockIdError[]
}

interface OffsetToken {
  token: Token
  start: number
  end: number
}

interface LexLine {
  tokens: OffsetToken[]
  endOffset: number
}

interface ParagraphSlot {
  firstPos: Position
  endOffset: number
  idToken: Token | null
  hasMisplacedId: boolean
  isEmpty: boolean
}

interface Insertion {
  offset: number
  text: string
}

const ALPHABET_LENGTH = BLOCK_ID_ALPHABET.length
const MAX_UNBIASED_BYTE = Math.floor(256 / ALPHABET_LENGTH) * ALPHABET_LENGTH
const MAX_ID_ATTEMPTS = 100_000

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function compareErrors(a: BlockIdError, b: BlockIdError): number {
  if (a.pos.file !== b.pos.file) return a.pos.file < b.pos.file ? -1 : 1
  return a.pos.line - b.pos.line || a.pos.col - b.pos.col
}

export function formatBlockIdError(error: BlockIdError): string {
  return `${formatPosition(error.pos)}: [${error.code}] ${error.message}`
}

function defaultNextId(): string {
  let out = ''
  while (out.length < BLOCK_ID_LENGTH) {
    const bytes = randomBytes(BLOCK_ID_LENGTH * 2)
    for (let i = 0; i < bytes.length && out.length < BLOCK_ID_LENGTH; i++) {
      const value = bytes[i]
      if (value !== undefined && value < MAX_UNBIASED_BYTE) {
        out += BLOCK_ID_ALPHABET.charAt(value % ALPHABET_LENGTH)
      }
    }
  }
  return out
}

function isHorizontalWhitespace(char: string): boolean {
  return char === ' ' || char === '\t'
}

function splitOffsetLines(tokens: readonly Token[]): LexLine[] {
  const lines: LexLine[] = []
  let current: OffsetToken[] = []
  let offset = 0
  for (const token of tokens) {
    const start = offset
    const end = offset + token.text.length
    offset = end
    if (token.kind === 'bom') continue
    if (token.kind === 'newline') {
      lines.push({ tokens: current, endOffset: start })
      current = []
    } else {
      current.push({ token, start, end })
    }
  }
  if (current.length > 0) lines.push({ tokens: current, endOffset: offset })
  return lines
}

function hasParagraphContent(lines: readonly LexLine[]): boolean {
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    const line = lines[lineIndex]
    if (line === undefined) continue
    for (let i = 0; i < line.tokens.length; i++) {
      const item = line.tokens[i]
      if (item === undefined) continue
      const { kind, text } = item.token
      if (kind === 'blank' || kind === 'space' || kind === 'separator' || kind === 'id') continue
      if (kind === 'speaker' && lineIndex === 0 && i === 0) continue
      if (kind === 'text' && text.trim().length === 0) continue
      return true
    }
  }
  return false
}

function extractParagraphSlot(lines: readonly LexLine[]): ParagraphSlot | null {
  const firstToken = lines[0]?.tokens[0]?.token
  const lastLine = lines[lines.length - 1]
  if (firstToken === undefined || lastLine === undefined) return null

  let idToken: Token | null = null
  let hasMisplacedId = false
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    const line = lines[lineIndex]
    if (line === undefined) continue
    const nonSpace = line.tokens.filter((item) => item.token.kind !== 'space')
    const tail = nonSpace[nonSpace.length - 1]
    for (const item of nonSpace) {
      if (item.token.kind !== 'id') continue
      if (lineIndex === lines.length - 1 && item === tail) idToken = item.token
      else hasMisplacedId = true
    }
  }

  return {
    firstPos: firstToken.pos,
    endOffset: lastLine.endOffset,
    idToken,
    hasMisplacedId,
    isEmpty: !hasParagraphContent(lines),
  }
}

function collectParagraphSlots(source: string, file: string): ParagraphSlot[] {
  const lines = splitOffsetLines(lex(source, file))
  const slots: ParagraphSlot[] = []
  let pending: LexLine[] = []

  const flush = (): void => {
    if (pending.length === 0) return
    const slot = extractParagraphSlot(pending)
    pending = []
    if (slot !== null) slots.push(slot)
  }

  for (const line of lines) {
    const first = line.tokens[0]?.token
    if (first === undefined || first.kind === 'blank') {
      flush()
    } else if (first.kind === 'directive') {
      flush()
    } else {
      if (first.kind === 'speaker') flush()
      pending.push(line)
    }
  }
  flush()
  return slots
}

function mapParseError(error: ParseError): BlockIdError {
  if (error.code === 'duplicate-id' || error.code === 'malformed-id' || error.code === 'id-position') {
    return { code: error.code, message: error.message, pos: error.pos }
  }
  return { code: 'parse-error', message: error.message, pos: error.pos }
}

function applyInsertions(source: string, insertions: readonly Insertion[]): string {
  if (insertions.length === 0) return source
  const parts: string[] = []
  let cursor = 0
  for (const insertion of insertions) {
    parts.push(source.slice(cursor, insertion.offset))
    parts.push(insertion.text)
    cursor = insertion.offset
  }
  parts.push(source.slice(cursor))
  return parts.join('')
}

function pickFreshId(nextId: () => string, used: ReadonlySet<string>, tombstones: ReadonlySet<string>): string {
  for (let attempt = 0; attempt < MAX_ID_ATTEMPTS; attempt++) {
    const candidate = nextId()
    if (!isBlockId(candidate)) {
      throw new Error(`id generator returned invalid block id "${candidate}"`)
    }
    if (!used.has(candidate) && !tombstones.has(candidate)) return candidate
  }
  throw new Error('unable to allocate a unique block id without colliding with active or tombstoned ids')
}

function scanFiles(files: readonly SourceFile[], tombstones: ReadonlySet<string>): {
  slotsByFile: ParagraphSlot[][]
  activeIds: Set<string>
  errors: BlockIdError[]
} {
  const registry: BlockIdRegistry = new Map()
  const activeIds = new Set<string>()
  const slotsByFile: ParagraphSlot[][] = []
  const errors: BlockIdError[] = []

  for (const { file, source } of files) {
    const parsed = parseBmd(source, file, registry)
    for (const error of parsed.errors) errors.push(mapParseError(error))

    const slots = collectParagraphSlots(source, file)
    slotsByFile.push(slots)
    for (const slot of slots) {
      if (slot.idToken === null) continue
      const id = slot.idToken.text.slice(1)
      if (!isBlockId(id)) continue
      if (tombstones.has(id)) {
        errors.push({
          code: 'tombstoned-id',
          message: `block id ^${id} is tombstoned and cannot be reused`,
          pos: slot.idToken.pos,
        })
      } else {
        activeIds.add(id)
      }
    }
  }

  return { slotsByFile, activeIds, errors }
}

export function assignBlockIds(files: readonly SourceFile[], options: AssignBlockIdsOptions = {}): AssignBlockIdsResult {
  const tombstoneSet = new Set<string>(options.tombstones ?? [])
  const previousSet = new Set<string>(options.previousIds ?? [])
  const nextId = options.nextId ?? defaultNextId

  const { slotsByFile, activeIds, errors } = scanFiles(files, tombstoneSet)
  if (errors.length > 0) {
    errors.sort(compareErrors)
    return {
      files: files.map(({ file, source }) => ({ file, source, changed: false })),
      activeIds: Array.from(activeIds).sort(compareStrings),
      tombstones: Array.from(tombstoneSet).sort(compareStrings),
      addedIds: [],
      removedIds: [],
      changed: false,
      errors,
    }
  }

  const removedIds: string[] = []
  for (const id of previousSet) {
    if (!activeIds.has(id)) {
      tombstoneSet.add(id)
      removedIds.push(id)
    }
  }
  removedIds.sort(compareStrings)

  const addedIds: string[] = []
  const outputFiles: AssignedFile[] = []
  let filesChanged = false

  for (let fileIndex = 0; fileIndex < files.length; fileIndex++) {
    const entry = files[fileIndex]
    const slots = slotsByFile[fileIndex]
    if (entry === undefined || slots === undefined) continue
    const insertions: Insertion[] = []

    for (const slot of slots) {
      if (slot.idToken !== null || slot.hasMisplacedId || slot.isEmpty) continue
      const newId = pickFreshId(nextId, activeIds, tombstoneSet)
      activeIds.add(newId)
      addedIds.push(newId)
      const prevChar = slot.endOffset > 0 ? entry.source.charAt(slot.endOffset - 1) : ''
      const text = isHorizontalWhitespace(prevChar) ? `^${newId}` : ` ^${newId}`
      insertions.push({ offset: slot.endOffset, text })
    }

    const updated = applyInsertions(entry.source, insertions)
    const changed = updated !== entry.source
    if (changed) filesChanged = true
    outputFiles.push({ file: entry.file, source: updated, changed })
  }

  return {
    files: outputFiles,
    activeIds: Array.from(activeIds).sort(compareStrings),
    tombstones: Array.from(tombstoneSet).sort(compareStrings),
    addedIds,
    removedIds,
    changed: filesChanged || removedIds.length > 0,
    errors: [],
  }
}

export function checkReleaseBlockIds(files: readonly SourceFile[], tombstones: Iterable<string> = []): ReleaseCheckResult {
  const tombstoneSet = new Set<string>(tombstones)
  const { slotsByFile, activeIds, errors } = scanFiles(files, tombstoneSet)

  for (let fileIndex = 0; fileIndex < files.length; fileIndex++) {
    const slots = slotsByFile[fileIndex]
    if (slots === undefined) continue
    for (const slot of slots) {
      if (slot.idToken === null && !slot.hasMisplacedId && !slot.isEmpty) {
        errors.push({
          code: 'missing-id',
          message: 'paragraph is missing a block id (^xxxx)',
          pos: slot.firstPos,
        })
      }
    }
  }

  errors.sort(compareErrors)
  return {
    activeIds: Array.from(activeIds).sort(compareStrings),
    errors,
  }
}
