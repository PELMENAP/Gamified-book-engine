import { BLOCK_ID_PATTERN, CHAPTER_ID_PATTERN, PART_ID_PATTERN, SAVE_SCHEMA_VERSION } from '@gbe/format'
import type {
  CardId,
  ChapterLogRecord,
  Highlight,
  Locale,
  OpenedLock,
  ReaderSettings,
  ReadingPosition,
  SaveFile,
} from '@gbe/format'
import { decodeChapterLog } from './save-log.ts'

export type SaveErrorCode =
  | 'invalid-json-shape'
  | 'unsupported-version'
  | 'invalid-field'
  | 'book-mismatch'
  | 'corrupt-log'

export interface SaveError {
  code: SaveErrorCode
  path: string
  message: string
}

export interface MigrateSaveOptions {
  defaultLocale: Locale
  expectedBookId?: string
  maxBytes?: number
}

export interface MigrateSaveResult {
  save: SaveFile | null
  migratedFrom: number | null
  errors: SaveError[]
}

const VALID_PACING = new Set<string>(['authored', 'flow', 'para'])
const VALID_LAYOUT = new Set<string>(['pages', 'scroll'])
const VALID_FONT = new Set<string>(['default', 'simple'])
const VALID_THEME = new Set<string>(['light', 'dark', 'sepia', 'system'])
const VALID_CONTRAST = new Set<string>(['normal', 'high'])
const FONT_SCALE_MIN = 0.5
const FONT_SCALE_MAX = 3
const LINE_HEIGHT_MIN = 1
const LINE_HEIGHT_MAX = 3

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
}

function isPositiveInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1
}

export function createDefaultSettings(defaultLocale: Locale): ReaderSettings {
  return {
    pacing: 'authored',
    layout: 'pages',
    fontScale: 1,
    lineHeight: 1.5,
    font: 'default',
    theme: 'system',
    contrast: 'normal',
    sound: true,
    log: true,
    locale: defaultLocale,
  }
}

export function createInitialSave(bookId: string, contentVersion: number, defaultLocale: Locale): SaveFile {
  return {
    schemaVersion: SAVE_SCHEMA_VERSION,
    bookId,
    contentVersion,
    runN: 1,
    cardsByPart: {},
    laws: {},
    facts: {},
    position: null,
    highlights: [],
    locks: [],
    chapters: [],
    settings: createDefaultSettings(defaultLocale),
    lastOpenedAt: 0,
  }
}

function stepMigrate(obj: Record<string, unknown>, fromVersion: number, options: MigrateSaveOptions): Record<string, unknown> {
  let current: Record<string, unknown> = { ...obj }
  let version = fromVersion
  while (version < SAVE_SCHEMA_VERSION) {
    if (version === 1) {
      const settings = isRecord(current['settings']) ? { ...current['settings'] } : current['settings']
      if (isRecord(settings)) {
        const locale = settings['locale']
        if (typeof locale !== 'string' || locale.length === 0) {
          settings['locale'] = options.defaultLocale
        }
      }
      current = { ...current, schemaVersion: 2, settings }
      version = 2
    } else if (version === 2) {
      const settings = isRecord(current['settings']) ? { ...current['settings'], layout: 'pages' } : current['settings']
      current = { ...current, schemaVersion: 3, settings }
      version = 3
    } else {
      break
    }
  }
  return current
}

export function migrateSave(raw: unknown, options: MigrateSaveOptions): MigrateSaveResult {
  const errors: SaveError[] = []
  const add = (code: SaveErrorCode, path: string, message: string): void => {
    errors.push({ code, path, message })
  }

  let input: unknown = raw
  if (typeof raw === 'string') {
    if (options.maxBytes !== undefined && raw.length > options.maxBytes) {
      add('invalid-json-shape', '', `save size ${raw.length} exceeds limit ${options.maxBytes}`)
      return { save: null, migratedFrom: null, errors }
    }
    try {
      input = JSON.parse(raw)
    } catch {
      add('invalid-json-shape', '', 'invalid JSON')
      return { save: null, migratedFrom: null, errors }
    }
  }

  if (!isRecord(input)) {
    add('invalid-json-shape', '', 'expected save root object')
    return { save: null, migratedFrom: null, errors }
  }

  const rawVersion = input['schemaVersion']
  if (!isPositiveInt(rawVersion)) {
    add('unsupported-version', 'schemaVersion', 'schemaVersion must be a positive integer')
    return { save: null, migratedFrom: null, errors }
  }
  if (rawVersion > SAVE_SCHEMA_VERSION) {
    add(
      'unsupported-version',
      'schemaVersion',
      `unsupported schemaVersion ${rawVersion}; maximum supported is ${SAVE_SCHEMA_VERSION}`,
    )
    return { save: null, migratedFrom: null, errors }
  }

  const migratedFrom = rawVersion < SAVE_SCHEMA_VERSION ? rawVersion : null
  const obj = rawVersion < SAVE_SCHEMA_VERSION ? stepMigrate(input, rawVersion, options) : input

  const bookId = obj['bookId']
  if (typeof bookId !== 'string' || bookId.length === 0) {
    add('invalid-field', 'bookId', 'bookId must be a non-empty string')
  } else if (options.expectedBookId !== undefined && bookId !== options.expectedBookId) {
    add('book-mismatch', 'bookId', `bookId "${bookId}" does not match expected "${options.expectedBookId}"`)
  }

  const contentVersion = obj['contentVersion']
  if (!isPositiveInt(contentVersion)) add('invalid-field', 'contentVersion', 'contentVersion must be a positive integer')

  const runN = obj['runN']
  if (!isPositiveInt(runN)) add('invalid-field', 'runN', 'runN must be an integer >= 1')

  const cardsByPart: Record<string, CardId[]> = {}
  const rawCards = obj['cardsByPart']
  if (!isRecord(rawCards)) {
    add('invalid-field', 'cardsByPart', 'cardsByPart must be an object')
  } else {
    for (const [partId, list] of Object.entries(rawCards)) {
      if (!PART_ID_PATTERN.test(partId)) {
        add('invalid-field', `cardsByPart.${partId}`, `invalid part id "${partId}"`)
        continue
      }
      if (!Array.isArray(list)) {
        add('invalid-field', `cardsByPart.${partId}`, 'expected array of card ids')
        continue
      }
      const clean: CardId[] = []
      for (let i = 0; i < list.length; i++) {
        const cardId = list[i]
        if (typeof cardId !== 'string' || cardId.length === 0) {
          add('invalid-field', `cardsByPart.${partId}[${i}]`, 'card id must be a non-empty string')
        } else {
          clean.push(cardId)
        }
      }
      cardsByPart[partId] = clean
    }
  }

  const laws: Record<string, string> = {}
  const rawLaws = obj['laws']
  if (!isRecord(rawLaws)) {
    add('invalid-field', 'laws', 'laws must be an object')
  } else {
    for (const [key, value] of Object.entries(rawLaws)) {
      if (key.length === 0 || typeof value !== 'string' || value.length === 0) {
        add('invalid-field', `laws.${key}`, 'law value must be a non-empty string')
      } else {
        laws[key] = value
      }
    }
  }

  const facts: Record<string, string> = {}
  const rawFacts = obj['facts']
  if (!isRecord(rawFacts)) {
    add('invalid-field', 'facts', 'facts must be an object')
  } else {
    for (const [key, value] of Object.entries(rawFacts)) {
      if (key.length === 0 || typeof value !== 'string') {
        add('invalid-field', `facts.${key}`, 'fact value must be a string')
      } else {
        facts[key] = value
      }
    }
  }

  let position: ReadingPosition | null = null
  const rawPos = obj['position']
  if (rawPos !== null && rawPos !== undefined) {
    if (!isRecord(rawPos)) {
      add('invalid-field', 'position', 'position must be an object or null')
    } else {
      const block = rawPos['block']
      const offset = rawPos['offset']
      if (typeof block !== 'string' || !BLOCK_ID_PATTERN.test(block)) {
        add('invalid-field', 'position.block', 'position.block must match BLOCK_ID_PATTERN')
      }
      if (!isNonNegativeInt(offset)) {
        add('invalid-field', 'position.offset', 'position.offset must be a non-negative integer')
      }
      if (typeof block === 'string' && BLOCK_ID_PATTERN.test(block) && isNonNegativeInt(offset)) {
        position = { block, offset }
      }
    }
  }

  const highlights: Highlight[] = []
  const rawHighlights = obj['highlights']
  if (!Array.isArray(rawHighlights)) {
    add('invalid-field', 'highlights', 'highlights must be an array')
  } else {
    for (let i = 0; i < rawHighlights.length; i++) {
      const item = rawHighlights[i]
      if (!isRecord(item)) {
        add('invalid-field', `highlights[${i}]`, 'highlight must be an object')
        continue
      }
      const block = item['block']
      const start = item['start']
      const end = item['end']
      if (typeof block !== 'string' || !BLOCK_ID_PATTERN.test(block)) {
        add('invalid-field', `highlights[${i}].block`, 'invalid block id')
      } else if (!isNonNegativeInt(start) || !isNonNegativeInt(end) || start > end) {
        add('invalid-field', `highlights[${i}]`, 'highlight range must satisfy 0 <= start <= end')
      } else {
        highlights.push({ block, start, end })
      }
    }
  }

  const locks: OpenedLock[] = []
  const rawLocks = obj['locks']
  if (!Array.isArray(rawLocks)) {
    add('invalid-field', 'locks', 'locks must be an array')
  } else {
    for (let i = 0; i < rawLocks.length; i++) {
      const item = rawLocks[i]
      if (!isRecord(item)) {
        add('invalid-field', `locks[${i}]`, 'lock must be an object')
        continue
      }
      const lock = item['lock']
      const wrappedCek = item['wrappedCek']
      if (typeof lock !== 'string' || lock.length === 0 || typeof wrappedCek !== 'string' || wrappedCek.length === 0) {
        add('invalid-field', `locks[${i}]`, 'lock and wrappedCek must be non-empty strings')
      } else {
        locks.push({ lock, wrappedCek })
      }
    }
  }

  const chapters: ChapterLogRecord[] = []
  const rawChapters = obj['chapters']
  if (!Array.isArray(rawChapters)) {
    add('invalid-field', 'chapters', 'chapters must be an array')
  } else {
    for (let i = 0; i < rawChapters.length; i++) {
      const item = rawChapters[i]
      if (!isRecord(item)) {
        add('invalid-field', `chapters[${i}]`, 'chapter record must be an object')
        continue
      }
      const chapter = item['chapter']
      const chVersion = item['contentVersion']
      const blocks = item['blocks']
      const dwellMs = item['dwellMs']
      const visits = item['visits']
      const flags = item['flags']
      const decayStage = item['decayStage']
      if (
        typeof chapter !== 'string' ||
        !CHAPTER_ID_PATTERN.test(chapter) ||
        !isPositiveInt(chVersion) ||
        !Array.isArray(blocks) ||
        !blocks.every((b) => typeof b === 'string') ||
        typeof dwellMs !== 'string' ||
        typeof visits !== 'string' ||
        typeof flags !== 'string' ||
        typeof decayStage !== 'string'
      ) {
        add('invalid-field', `chapters[${i}]`, 'invalid chapter log record fields')
        continue
      }
      const record: ChapterLogRecord = {
        chapter,
        contentVersion: chVersion,
        blocks: blocks.slice(),
        dwellMs,
        visits,
        flags,
        decayStage,
      }
      const decoded = decodeChapterLog(record)
      if (decoded.log === null) {
        add('corrupt-log', `chapters[${i}]`, decoded.error ?? 'corrupt chapter log')
      } else {
        chapters.push(record)
      }
    }
  }

  let settings: ReaderSettings | null = null
  const rawSettings = obj['settings']
  if (!isRecord(rawSettings)) {
    add('invalid-field', 'settings', 'settings must be an object')
  } else {
    const pacing = rawSettings['pacing']
    const layout = rawSettings['layout']
    const fontScale = rawSettings['fontScale']
    const lineHeight = rawSettings['lineHeight']
    const font = rawSettings['font']
    const theme = rawSettings['theme']
    const contrast = rawSettings['contrast']
    const sound = rawSettings['sound']
    const log = rawSettings['log']
    const locale = rawSettings['locale']

    if (typeof pacing !== 'string' || !VALID_PACING.has(pacing)) add('invalid-field', 'settings.pacing', 'invalid pacing mode')
    if (typeof layout !== 'string' || !VALID_LAYOUT.has(layout)) add('invalid-field', 'settings.layout', 'invalid page layout')
    if (typeof fontScale !== 'number' || !Number.isFinite(fontScale) || fontScale < FONT_SCALE_MIN || fontScale > FONT_SCALE_MAX) {
      add('invalid-field', 'settings.fontScale', `fontScale must be in ${FONT_SCALE_MIN}..${FONT_SCALE_MAX}`)
    }
    if (typeof lineHeight !== 'number' || !Number.isFinite(lineHeight) || lineHeight < LINE_HEIGHT_MIN || lineHeight > LINE_HEIGHT_MAX) {
      add('invalid-field', 'settings.lineHeight', `lineHeight must be in ${LINE_HEIGHT_MIN}..${LINE_HEIGHT_MAX}`)
    }
    if (typeof font !== 'string' || !VALID_FONT.has(font)) add('invalid-field', 'settings.font', 'invalid font')
    if (typeof theme !== 'string' || !VALID_THEME.has(theme)) add('invalid-field', 'settings.theme', 'invalid theme')
    if (typeof contrast !== 'string' || !VALID_CONTRAST.has(contrast)) add('invalid-field', 'settings.contrast', 'invalid contrast')
    if (typeof sound !== 'boolean') add('invalid-field', 'settings.sound', 'sound must be boolean')
    if (typeof log !== 'boolean') add('invalid-field', 'settings.log', 'log must be boolean')
    if (typeof locale !== 'string' || locale.length === 0) add('invalid-field', 'settings.locale', 'locale must be non-empty string')

    if (
      typeof pacing === 'string' &&
      VALID_PACING.has(pacing) &&
      typeof layout === 'string' &&
      VALID_LAYOUT.has(layout) &&
      typeof fontScale === 'number' &&
      Number.isFinite(fontScale) &&
      fontScale >= FONT_SCALE_MIN &&
      fontScale <= FONT_SCALE_MAX &&
      typeof lineHeight === 'number' &&
      Number.isFinite(lineHeight) &&
      lineHeight >= LINE_HEIGHT_MIN &&
      lineHeight <= LINE_HEIGHT_MAX &&
      typeof font === 'string' &&
      VALID_FONT.has(font) &&
      typeof theme === 'string' &&
      VALID_THEME.has(theme) &&
      typeof contrast === 'string' &&
      VALID_CONTRAST.has(contrast) &&
      typeof sound === 'boolean' &&
      typeof log === 'boolean' &&
      typeof locale === 'string' &&
      locale.length > 0
    ) {
      settings = {
        pacing: pacing as ReaderSettings['pacing'],
        layout: layout as ReaderSettings['layout'],
        fontScale,
        lineHeight,
        font: font as ReaderSettings['font'],
        theme: theme as ReaderSettings['theme'],
        contrast: contrast as ReaderSettings['contrast'],
        sound,
        log,
        locale,
      }
    }
  }

  const lastOpenedAt = obj['lastOpenedAt']
  if (typeof lastOpenedAt !== 'number' || !Number.isFinite(lastOpenedAt) || lastOpenedAt < 0) {
    add('invalid-field', 'lastOpenedAt', 'lastOpenedAt must be a finite non-negative number')
  }

  if (
    errors.length > 0 ||
    typeof bookId !== 'string' ||
    !isPositiveInt(contentVersion) ||
    !isPositiveInt(runN) ||
    settings === null ||
    typeof lastOpenedAt !== 'number'
  ) {
    return { save: null, migratedFrom, errors }
  }

  return {
    save: {
      schemaVersion: SAVE_SCHEMA_VERSION,
      bookId,
      contentVersion,
      runN,
      cardsByPart,
      laws,
      facts,
      position,
      highlights,
      locks,
      chapters,
      settings,
      lastOpenedAt,
    },
    migratedFrom,
    errors: [],
  }
}
