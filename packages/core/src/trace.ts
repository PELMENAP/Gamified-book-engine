import {
  CHAPTER_ID_PATTERN, isBlockId, MAX_ACTIVE_CARDS, MAX_LAWS, SCENE_ID_PATTERN,
  TRACE_FLAG_CLOSING, TRACE_FLAG_HIGHLIGHT, TRACE_FLAG_PAUSE, TRACE_FORMAT, TRACE_MAX_ENTRIES,
  type DeckSource, type LawSource, type SceneCode, type TraceCode, type TraceEntry,
} from '@gbe/format'
import { validateCardSelection } from './cards.ts'

export interface TraceScope {
  bookId: string
  contentVersion: number
}

export interface SceneScope extends TraceScope {
  chapterId: string
  seenScenes: ReadonlySet<string>
  deck: DeckSource
  laws: readonly LawSource[]
}

const ALL_FLAGS = TRACE_FLAG_HIGHLIGHT | TRACE_FLAG_PAUSE | TRACE_FLAG_CLOSING

function record(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === null || proto === Object.prototype
}

function fields(value: unknown, names: readonly string[]): value is Record<string, unknown> {
  return record(value) && Object.keys(value).length === names.length && names.every(name => Object.hasOwn(value, name))
}

function id(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 256 &&
    !/[\s\p{Cc}\p{Cs}]/u.test(value) && value !== '__proto__' && value !== 'constructor' && value !== 'prototype'
}

function edition(value: Record<string, unknown>, scope: TraceScope) {
  return value['format'] === TRACE_FORMAT && id(scope.bookId) && scope.bookId === value['bookId'] &&
    Number.isSafeInteger(scope.contentVersion) && scope.contentVersion >= 1 && scope.contentVersion === value['contentVersion']
}

export function validateTraceCode(raw: unknown, scope: TraceScope): TraceCode | null {
  if (!fields(raw, ['format', 'bookId', 'contentVersion', 'entries']) || !edition(raw, scope)) return null
  const values = raw['entries']
  if (!Array.isArray(values) || !values.length || values.length > TRACE_MAX_ENTRIES) return null
  const entries: TraceEntry[] = []
  const ids = new Set<string>()
  let closed = false
  for (const value of values) {
    if (!fields(value, ['block', 'flags'])) return null
    const { block, flags } = value
    if (typeof block !== 'string' || !isBlockId(block) || ids.has(block) ||
        typeof flags !== 'number' || !Number.isInteger(flags) || flags < 1 || flags > ALL_FLAGS) return null
    if (flags & TRACE_FLAG_CLOSING) {
      if (closed) return null
      closed = true
    }
    ids.add(block)
    entries.push({ block, flags })
  }
  return { format: TRACE_FORMAT, bookId: scope.bookId, contentVersion: scope.contentVersion, entries }
}

export function validateSceneCode(raw: unknown, scope: SceneScope): SceneCode | null {
  if (!fields(raw, ['format', 'bookId', 'contentVersion', 'scene', 'cards', 'laws']) || !edition(raw, scope)) return null
  const { scene, cards, laws } = raw
  if (typeof scene !== 'string' || !SCENE_ID_PATTERN.test(scene) || !CHAPTER_ID_PATTERN.test(scope.chapterId) ||
      !scene.startsWith(scope.chapterId + '.') || !scope.seenScenes.has(scene)) return null
  if (!Array.isArray(cards) || cards.length > MAX_ACTIVE_CARDS || !cards.every(id) ||
      !validateCardSelection(scope.deck, cards, '', true).ok) return null
  if (!record(laws) || Object.keys(laws).length > MAX_LAWS) return null
  const selected: Record<string, string> = {}
  for (const [lawId, value] of Object.entries(laws)) {
    if (!id(lawId) || !id(value)) return null
    const source = scope.laws.find(law => law.id === lawId)
    if (!source?.values.includes(value)) return null
    selected[lawId] = value
  }
  return {
    format: TRACE_FORMAT,
    bookId: scope.bookId,
    contentVersion: scope.contentVersion,
    scene,
    cards: cards.slice(),
    laws: selected,
  }
}
