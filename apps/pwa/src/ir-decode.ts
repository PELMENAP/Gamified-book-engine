import { isInterrogations, isReaderPortrait, type Interrogation, type ReaderPortrait } from '@gbe/format'
import { decodeReaderLabels, type ReaderLabels } from '@gbe/format'
import { CHAPTER_ID_PATTERN, EXPR_MAX_LENGTH, IR_FORMAT, isBlockId, LAYER_ORDER, READER_META_FORMAT } from '@gbe/format'
import { isLockReferences, type LockReference } from '@gbe/platform'
import type { ChapterTranslations, ResolvedGlossaryForm } from '@gbe/core'
import { decodeTranslations } from './translations.ts'
import type {
  Block,
  BlockId,
  BlockKind,
  CompiledChapter,
  Cue,
  CueKind,
  DecayRule,
  DeckSource,
  LawSource,
  Layer,
  Mod,
  ModOp,
  Pace,
  Run,
  Scene,
} from '@gbe/format'

export interface ReaderGlossary {
  entries: { meaning: string; origin: string | null; forms: ResolvedGlossaryForm[] }[]
}

export interface PwaMeta {
  bookId: string
  title: string
  contentVersion: number
  defaultLocale: string
  locales?: string[]
  translations?: ChapterTranslations
  chapterId: string
  chapterOrder?: string[]
  chapterBlocks?: BlockId[][]
  partId: string
  deck: DeckSource
  laws: LawSource[]
  locks?: LockReference[]
  interrogations?: Interrogation[]
  portrait?: ReaderPortrait
  glossary?: ReaderGlossary
  labels?: ReaderLabels
  blockOrder: BlockId[]
}

export interface DecodeResult<T> {
  value: T | null
  error: string | null
}

const LAYER_SET = new Set<string>(LAYER_ORDER)
const MOD_OP_SET = new Set<string>(['before', 'after', 'replace', 'remove'])
const BLOCK_KIND_SET = new Set<string>(['p', 'line', 'heading', 'recap', 'portrait', 'interrogation', 'lock'])
const PACE_SET = new Set<string>(['flow', 'para', 'word'])
const CUE_KIND_SET = new Set<string>(['ambience', 'mood', 'pulse'])
const INT16_MIN = -32768
const INT16_MAX = 32767

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function asInt(value: unknown, label: string, min: number, max = Number.MAX_SAFE_INTEGER): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new Error(`invalid ${label}`)
  }
  return value
}

function asString(value: unknown, label: string): string {
  if (typeof value !== 'string') throw new Error(`invalid ${label}`)
  return value
}

function asBoolean(value: unknown, label: string): boolean {
  if (typeof value !== 'boolean') throw new Error(`invalid ${label}`)
  return value
}

function asArray(value: unknown, label: string): unknown[] {
  if (!Array.isArray(value)) throw new Error(`invalid ${label}`)
  return value
}

function decodeRun(raw: unknown, stringCount: number, exprCount: number, label: string): Run {
  if (!isRecord(raw)) throw new Error(`invalid ${label}`)
  const run: Run = { text: asInt(raw['text'], `${label}.text`, 0, stringCount - 1) }
  if (raw['when'] !== undefined) run.when = asInt(raw['when'], `${label}.when`, 0, exprCount - 1)
  if (raw['decayStage'] !== undefined) run.decayStage = asInt(raw['decayStage'], `${label}.decayStage`, 0)
  if (raw['word'] !== undefined) run.word = asInt(raw['word'], `${label}.word`, 0)
  if (raw['wordForm'] !== undefined) run.wordForm = asInt(raw['wordForm'], `${label}.wordForm`, 0)
  if (raw['tempo'] !== undefined) {
    if (raw['tempo'] !== 'word') throw new Error(`invalid ${label}.tempo`)
    run.tempo = 'word'
  }
  return run
}

function decodeBlock(raw: unknown, stringCount: number, exprCount: number, label: string): Block {
  if (!isRecord(raw)) throw new Error(`invalid ${label}`)
  const kind = asString(raw['kind'], `${label}.kind`)
  if (!BLOCK_KIND_SET.has(kind)) throw new Error(`invalid ${label}.kind`)
  const block: Block = {
    id: asString(raw['id'], `${label}.id`),
    index: asInt(raw['index'], `${label}.index`, 0),
    kind: kind as BlockKind,
    core: asBoolean(raw['core'], `${label}.core`),
    optional: asBoolean(raw['optional'], `${label}.optional`),
    themes: asInt(raw['themes'], `${label}.themes`, 0, 0xffffffff),
    wordCount: asInt(raw['wordCount'], `${label}.wordCount`, 0),
    runs: asArray(raw['runs'], `${label}.runs`).map((item, i) => decodeRun(item, stringCount, exprCount, `${label}.runs[${i}]`)),
  }
  if (raw['speaker'] !== undefined) block.speaker = asInt(raw['speaker'], `${label}.speaker`, 0)
  return block
}

function decodeDecay(raw: unknown, label: string): DecayRule {
  if (!isRecord(raw)) throw new Error(`invalid ${label}`)
  if (raw['kind'] === 'none') return { kind: 'none' }
  if (raw['kind'] === 'visits') return { kind: 'visits', step: asInt(raw['step'], `${label}.step`, 1) }
  if (raw['kind'] === 'chapter') return { kind: 'chapter', chapter: asString(raw['chapter'], `${label}.chapter`) }
  throw new Error(`invalid ${label}.kind`)
}

function decodeScene(raw: unknown, stringCount: number, label: string): Scene {
  if (!isRecord(raw)) throw new Error(`invalid ${label}`)
  const pace = asString(raw['pace'], `${label}.pace`)
  if (!PACE_SET.has(pace)) throw new Error(`invalid ${label}.pace`)
  const scene: Scene = {
    id: asString(raw['id'], `${label}.id`),
    firstBlock: asInt(raw['firstBlock'], `${label}.firstBlock`, 0),
    blockCount: asInt(raw['blockCount'], `${label}.blockCount`, 0),
    mood: asInt(raw['mood'], `${label}.mood`, 0, stringCount - 1),
    pace: pace as Pace,
    themes: asInt(raw['themes'], `${label}.themes`, 0, 0xffffffff),
    decay: decodeDecay(raw['decay'], `${label}.decay`),
  }
  if (raw['pov'] !== undefined) scene.pov = asInt(raw['pov'], `${label}.pov`, 0)
  if (raw['ambience'] !== undefined) scene.ambience = asInt(raw['ambience'], `${label}.ambience`, 0, stringCount - 1)
  return scene
}

function decodeMod(raw: unknown, stringCount: number, exprCount: number, label: string): Mod {
  if (!isRecord(raw)) throw new Error(`invalid ${label}`)
  const layer = asString(raw['layer'], `${label}.layer`)
  if (!LAYER_SET.has(layer)) throw new Error(`invalid ${label}.layer`)
  const op = asString(raw['op'], `${label}.op`)
  if (!MOD_OP_SET.has(op)) throw new Error(`invalid ${label}.op`)
  const mod: Mod = {
    layer: layer as Layer,
    priority: asInt(raw['priority'], `${label}.priority`, INT16_MIN, INT16_MAX),
    when: asInt(raw['when'], `${label}.when`, 0, exprCount - 1),
    op: op as ModOp,
    target: asString(raw['target'], `${label}.target`),
  }
  if (raw['blocks'] !== undefined) {
    mod.blocks = asArray(raw['blocks'], `${label}.blocks`).map((b, i) =>
      decodeBlock(b, stringCount, exprCount, `${label}.blocks[${i}]`),
    )
  }
  return mod
}

function decodeCue(raw: unknown, stringCount: number, label: string): Cue {
  if (!isRecord(raw)) throw new Error(`invalid ${label}`)
  const kind = asString(raw['kind'], `${label}.kind`)
  if (!CUE_KIND_SET.has(kind)) throw new Error(`invalid ${label}.kind`)
  return {
    kind: kind as CueKind,
    block: asInt(raw['block'], `${label}.block`, 0),
    value: asInt(raw['value'], `${label}.value`, 0, stringCount - 1),
  }
}

export function decodeChapterIr(rawInput: string | unknown): DecodeResult<CompiledChapter> {
  try {
    const raw: unknown = typeof rawInput === 'string' ? JSON.parse(rawInput) : rawInput
    if (!isRecord(raw)) return { value: null, error: 'chapter IR must be an object' }
    const format = asInt(raw['format'], 'format', 1)
    if (format !== IR_FORMAT) return { value: null, error: `unsupported IR format ${format}` }
    const chapterId = asString(raw['chapterId'], 'chapterId')
    const contentVersion = asInt(raw['contentVersion'], 'contentVersion', 1)
    const strings = asArray(raw['strings'], 'strings').map((s, i) => asString(s, `strings[${i}]`))
    const exprs = asArray(raw['exprs'], 'exprs').map((item, i) => {
      const cells = asArray(item, `exprs[${i}]`)
      if (cells.length === 0 || cells.length > EXPR_MAX_LENGTH) throw new Error(`invalid exprs[${i}] length`)
      return Int16Array.from(cells.map((cell, j) => asInt(cell, `exprs[${i}][${j}]`, INT16_MIN, INT16_MAX)))
    })
    const scenes = asArray(raw['scenes'], 'scenes').map((item, i) => decodeScene(item, strings.length, `scenes[${i}]`))
    const blocks = asArray(raw['blocks'], 'blocks').map((item, i) => decodeBlock(item, strings.length, exprs.length, `blocks[${i}]`))
    const mods = asArray(raw['mods'], 'mods').map((item, i) => decodeMod(item, strings.length, exprs.length, `mods[${i}]`))
    const cues = asArray(raw['cues'], 'cues').map((item, i) => decodeCue(item, strings.length, `cues[${i}]`))
    return {
      value: { format, chapterId, contentVersion, strings, exprs, scenes, blocks, mods, cues },
      error: null,
    }
  } catch (error) {
    return { value: null, error: error instanceof Error ? error.message : 'invalid chapter IR' }
  }
}

function decodeNavigation(raw: Record<string, unknown>, chapterId: string, blocks: BlockId[]) {
  const version = raw['metaFormat'] === undefined ? 1 : asInt(raw['metaFormat'], 'metaFormat', 1, READER_META_FORMAT)
  if (version === 1) return { chapterOrder: [chapterId], chapterBlocks: [blocks] }
  const chapterOrder = asArray(raw['chapterOrder'], 'chapterOrder').map(value => asString(value, 'chapter'))
  if (!chapterOrder.includes(chapterId) || chapterOrder.length > 100 ||
      new Set(chapterOrder).size !== chapterOrder.length ||
      chapterOrder.some(id => !CHAPTER_ID_PATTERN.test(id))) throw new Error('invalid chapter order')
  if (chapterId !== chapterOrder[0]) return { chapterOrder }
  const seen = new Set<BlockId>()
  const chapterBlocks = asArray(raw['chapterBlocks'], 'chapterBlocks').map(list =>
    asArray(list, 'chapter blocks').map(value => {
      const id = asString(value, 'block id')
      if (!isBlockId(id) || seen.has(id)) throw new Error('invalid chapter index')
      seen.add(id)
      return id
    }),
  )
  const first = chapterBlocks[0]
  if (!first || chapterBlocks.length !== chapterOrder.length || first.length !== blocks.length ||
      first.some((id, i) => blocks[i] !== id)) throw new Error('invalid chapter index')
  return { chapterOrder, chapterBlocks }
}

function decodeGlossary(raw: unknown): ReaderGlossary | undefined {
  if (raw === undefined) return undefined
  const words = asArray(raw, 'glossary')
  if (!words.length) return undefined
  if (words.length > 65536) throw new Error('glossary too large')
  const entries: ReaderGlossary['entries'] = []
  for (const word of words) {
    if (!isRecord(word)) throw new Error('invalid glossary entry')
    const index = asInt(word['index'], 'glossary index', 0, 65535)
    if (Object.hasOwn(entries, index)) throw new Error('duplicate glossary entry')
    const meaning = asString(word['meaning'], 'glossary meaning')
    const origin = word['origin'] === null ? null : asString(word['origin'], 'glossary origin')
    const forms = asArray(word['forms'], 'glossary forms')
    if (!meaning.trim() || !forms.length || forms.length > 256) throw new Error('invalid glossary entry')
    entries[index] = {
      meaning,
      origin,
      forms: forms.map(form => {
        if (!isRecord(form)) throw new Error('invalid glossary form')
        const text = asString(form['word'], 'glossary word')
        const gloss = asString(form['gloss'], 'glossary gloss')
        const display = asString(form['display'], 'glossary display')
        if (!text.trim() || !gloss.trim() || !display.trim()) throw new Error('empty glossary form')
        return { word: text, gloss, stages: [display] }
      }),
    }
  }
  return { entries }
}

export function decodePwaMeta(rawInput: string | unknown): DecodeResult<PwaMeta> {
  try {
    const raw: unknown = typeof rawInput === 'string' ? JSON.parse(rawInput) : rawInput
    if (!isRecord(raw)) return { value: null, error: 'meta must be an object' }
    const bookId = asString(raw['bookId'], 'bookId')
    const title = asString(raw['title'], 'title')
    const contentVersion = asInt(raw['contentVersion'], 'contentVersion', 1)
    const defaultLocale = asString(raw['defaultLocale'], 'defaultLocale')
    const chapterId = asString(raw['chapterId'], 'chapterId')
    const partId = asString(raw['partId'], 'partId')
    if (bookId.length === 0 || defaultLocale.length === 0 || chapterId.length === 0 || partId.length === 0) {
      return { value: null, error: 'meta identifiers must be non-empty' }
    }
    const rawDeck = raw['deck']
    if (!isRecord(rawDeck) || !Array.isArray(rawDeck['cards'])) return { value: null, error: 'invalid meta.deck' }
    const rawLaws = asArray(raw['laws'], 'laws')
    const extended = raw['metaFormat'] === 2 || raw['metaFormat'] === 3 || raw['metaFormat'] === READER_META_FORMAT
    const labels = decodeReaderLabels(raw)
    const glossary = extended ? decodeGlossary(raw['glossary']) : undefined
    const locks = raw['locks']
    if (locks !== undefined && !isLockReferences(locks)) return { value: null, error: 'invalid meta.locks' }
    const blockOrder = asArray(raw['blockOrder'], 'blockOrder').map((id, i) => asString(id, `blockOrder[${i}]`))
    const navigation = decodeNavigation(raw, chapterId, blockOrder)
    const portrait = extended ? raw['portrait'] : undefined
    if (portrait !== undefined && (navigation.chapterOrder.at(-1) !== chapterId ||
      !isReaderPortrait(portrait, navigation.chapterOrder))) throw new Error('invalid portrait')
    const interrogations = extended ? raw['interrogations'] : undefined
    if (interrogations !== undefined) {
      const laws = new Map<string, string[]>()
      for (const law of rawLaws) {
        if (!isRecord(law)) throw new Error('invalid interrogation law')
        const id = asString(law['id'], 'law id')
        const values = asArray(law['values'], 'law values').map(value => asString(value, 'law value'))
        if (laws.has(id) || values.length !== new Set(values).size) throw new Error('duplicate law or value')
        laws.set(id, values)
      }
      if (!isInterrogations(interrogations, laws, blockOrder)) throw new Error('invalid interrogations')
    }
    if (locks) {
      const anchors = new Set(blockOrder)
      if (locks.some(lock => !anchors.has(lock.blockId))) return { value: null, error: 'unknown lock anchor' }
    }
    return {
      value: {
        bookId,
        title,
        contentVersion,
        defaultLocale,
        ...decodeTranslations(raw, defaultLocale),
        chapterId,
        partId,
        deck: rawDeck as unknown as DeckSource,
        laws: rawLaws as unknown as LawSource[],
        ...(locks ? { locks } : {}),
        ...(interrogations ? { interrogations } : {}),
        ...(glossary ? { glossary } : {}),
        ...(labels ? { labels } : {}),
        ...(portrait ? { portrait } : {}),
        ...navigation,
        blockOrder,
      },
      error: null,
    }
  } catch (error) {
    return { value: null, error: error instanceof Error ? error.message : 'invalid meta JSON' }
  }
}
