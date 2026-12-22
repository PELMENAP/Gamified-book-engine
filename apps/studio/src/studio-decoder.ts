import { EXPR_MAX_LENGTH, IR_FORMAT, LAYER_ORDER } from '@gbe/format'
import type { ChapterTranslations, ResolvedGlossaryTable } from '@gbe/core'
import type {
  Block,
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

export interface StudioDiagnostic {
  severity: 'error' | 'warning'
  code: string
  message: string
  pos: { file: string; line: number; col: number }
  blockId?: string
  sceneId?: string
  variant?: string
}

export interface StudioCardCost {
  cardId: string
  addedWords: number
  removedWords: number
  netWords: number
  covered: boolean
}

export interface StudioLintData {
  diagnostics: StudioDiagnostic[]
  errorsCount: number
  warningsCount: number
  matrix: {
    theoreticalVariants: number
    variantsChecked: number
    skippedExcluded: number
    durationMs: number
  }
  cardCosts: StudioCardCost[]
  localGroupsChecked: number
}

export interface StudioClientPayload {
  bookId: string
  title: string
  defaultLocale: string
  locales: string[]
  contentVersion: number
  chapters: string[]
  chapterId: string
  deck: DeckSource
  laws: LawSource[]
  glossary: ResolvedGlossaryTable | null
  translations?: ChapterTranslations
  chapter: CompiledChapter | null
  compileErrors: string[]
  lint: StudioLintData
  maxDecayStage: number
  builtAtMs: number
}

export interface DecodeStudioResult {
  value: StudioClientPayload | null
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

function decodeChapter(raw: unknown): CompiledChapter {
  if (!isRecord(raw)) throw new Error('invalid chapter object')
  const format = asInt(raw['format'], 'chapter.format', 1)
  if (format !== IR_FORMAT) throw new Error(`unsupported IR format ${format}`)
  const chapterId = asString(raw['chapterId'], 'chapter.chapterId')
  const contentVersion = asInt(raw['contentVersion'], 'chapter.contentVersion', 1)
  const strings = asArray(raw['strings'], 'chapter.strings').map((s, i) => asString(s, `strings[${i}]`))
  const exprs = asArray(raw['exprs'], 'chapter.exprs').map((item, i) => {
    const cells = asArray(item, `exprs[${i}]`)
    if (cells.length === 0 || cells.length > EXPR_MAX_LENGTH) throw new Error(`invalid exprs[${i}] length`)
    return Int16Array.from(cells.map((cell, j) => asInt(cell, `exprs[${i}][${j}]`, INT16_MIN, INT16_MAX)))
  })
  const scenes = asArray(raw['scenes'], 'chapter.scenes').map((item, i) => decodeScene(item, strings.length, `scenes[${i}]`))
  const blocks = asArray(raw['blocks'], 'chapter.blocks').map((item, i) => decodeBlock(item, strings.length, exprs.length, `blocks[${i}]`))
  const mods = asArray(raw['mods'], 'chapter.mods').map((item, i) => decodeMod(item, strings.length, exprs.length, `mods[${i}]`))
  const cues = asArray(raw['cues'], 'chapter.cues').map((item, i) => decodeCue(item, strings.length, `cues[${i}]`))
  return { format, chapterId, contentVersion, strings, exprs, scenes, blocks, mods, cues }
}

function decodeTranslations(raw: unknown, chapter: CompiledChapter | null, locales: string[], primary: string): ChapterTranslations {
  const rows = asArray(raw, 'translations')
  if (!chapter || rows.length > 64 || rows.length > locales.length) throw new Error('invalid translation data')
  const blocks = new Map(chapter.blocks.map(block => [block.id, block]))
  for (const mod of chapter.mods) for (const block of mod.blocks ?? []) blocks.set(block.id, block)
  const result = new Map<string, Map<string, string[]>>()
  for (const row of rows) {
    if (!isRecord(row)) throw new Error('invalid translation entry')
    const locale = asString(row['locale'], 'translation locale')
    const entries = row['blocks']
    if (primary === locale || !locales.includes(locale) || result.has(locale) || !isRecord(entries)) {
      throw new Error('invalid translation locale or blocks')
    }
    const table = new Map<string, string[]>()
    for (const [id, lines] of Object.entries(entries)) {
      const source = blocks.get(id)
      const values = asArray(lines, 'translation runs')
      if (!source || ['lock', 'portrait', 'interrogation'].includes(source.kind) || !values.length ||
          values.length !== source.runs.length) throw new Error('invalid translated block')
      table.set(id, values.map((value, i) => {
        const text = asString(value, 'translation text')
        const run = source.runs[i]
        if (!run || !!chapter.strings[run.text]?.trim() !== !!text.trim()) throw new Error('invalid translation whitespace')
        return text
      }))
    }
    result.set(locale, table)
  }
  return result
}

export function decodeStudioPayload(rawInput: string | unknown): DecodeStudioResult {
  try {
    const raw: unknown = typeof rawInput === 'string' ? JSON.parse(rawInput) : rawInput
    if (!isRecord(raw)) return { value: null, error: 'studio payload must be an object' }
    const bookId = asString(raw['bookId'], 'bookId')
    const title = asString(raw['title'], 'title')
    const defaultLocale = asString(raw['defaultLocale'], 'defaultLocale')
    const locales = asArray(raw['locales'], 'locales').map((item, i) => asString(item, `locales[${i}]`))
    const contentVersion = asInt(raw['contentVersion'], 'contentVersion', 1)
    const chapters = asArray(raw['chapters'], 'chapters').map((item, i) => asString(item, `chapters[${i}]`))
    const chapterId = asString(raw['chapterId'], 'chapterId')
    const rawDeck = raw['deck']
    if (!isRecord(rawDeck) || !Array.isArray(rawDeck['cards'])) return { value: null, error: 'invalid deck' }
    const rawLaws = asArray(raw['laws'], 'laws')
    const compileErrors = asArray(raw['compileErrors'], 'compileErrors').map((item, i) =>
      asString(item, `compileErrors[${i}]`),
    )
    const rawLint = raw['lint']
    if (!isRecord(rawLint)) return { value: null, error: 'invalid lint' }
    const maxDecayStage = asInt(raw['maxDecayStage'], 'maxDecayStage', 0)
    const builtAtMs = typeof raw['builtAtMs'] === 'number' && Number.isFinite(raw['builtAtMs']) ? raw['builtAtMs'] : 0
    const chapter = raw['chapter'] === null || raw['chapter'] === undefined ? null : decodeChapter(raw['chapter'])
    const glossary = raw['glossary'] === null || raw['glossary'] === undefined ? null : (raw['glossary'] as ResolvedGlossaryTable)

    return {
      value: {
        bookId,
        title,
        defaultLocale,
        locales,
        contentVersion,
        chapters,
        chapterId,
        deck: rawDeck as unknown as DeckSource,
        laws: rawLaws as unknown as LawSource[],
        glossary,
        ...(raw['translations'] === undefined ? {} : {
          translations: decodeTranslations(raw['translations'], chapter, locales, defaultLocale),
        }),
        chapter,
        compileErrors,
        lint: rawLint as unknown as StudioLintData,
        maxDecayStage,
        builtAtMs,
      },
      error: null,
    }
  } catch (error) {
    return { value: null, error: error instanceof Error ? error.message : 'invalid studio payload' }
  }
}
