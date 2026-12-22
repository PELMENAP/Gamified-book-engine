import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import type { ResolvedGlossaryTable } from '@gbe/core'
import {
  createGlossaryTable,
  encodeCompiledChapter,
  formatYamlError,
  loadBook,
  previewDemo,
  runChapterPipeline,
  serializeTranslations,
  toResolvedGlossaryTable,
} from '@gbe/compiler'
import type { CardCostEntry, ChapterLintReport, LintDiagnostic } from '@gbe/compiler'
import type { DeckSource, LawSource } from '@gbe/format'

export const DEFAULT_STUDIO_BOOK_DIR = resolve('packages/compiler/test/fixtures')
export const STUDIO_DEBOUNCE_MS = 150

export interface StudioPayload {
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
  translations?: ReturnType<typeof serializeTranslations>
  chapter: unknown | null
  compileErrors: string[]
  lint: {
    diagnostics: LintDiagnostic[]
    errorsCount: number
    warningsCount: number
    matrix: {
      theoreticalVariants: number
      variantsChecked: number
      skippedExcluded: number
      durationMs: number
    }
    cardCosts: CardCostEntry[]
    localGroupsChecked: number
  }
  maxDecayStage: number
  builtAtMs: number
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

export function isInsideNotesDir(rootDir: string, targetPath: string): boolean {
  const rel = relative(resolve(rootDir), resolve(targetPath))
  if (rel.startsWith('..')) return true
  const segments = rel.split(sep)
  return segments.includes('notes')
}

export function resolveStudioBookDir(envValue?: string): string {
  if (envValue === undefined || envValue.trim().length === 0) return DEFAULT_STUDIO_BOOK_DIR
  const resolved = resolve(envValue)
  if (resolved.split(sep).includes('notes')) {
    throw new Error('GBE_BOOK_DIR must not point inside a notes directory')
  }
  return resolved
}

function discoverStudioChapters(rootDir: string): string[] {
  const partsDir = join(rootDir, 'parts')
  if (!existsSync(partsDir)) return []
  const chapters: string[] = []
  const partEntries = readdirSync(partsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name !== 'notes')
    .sort((a, b) => compareStrings(a.name, b.name))
  for (const partEntry of partEntries) {
    const partPath = join(partsDir, partEntry.name)
    const chapterEntries = readdirSync(partPath, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name !== 'notes')
      .sort((a, b) => compareStrings(a.name, b.name))
    for (const chapterEntry of chapterEntries) {
      chapters.push(chapterEntry.name)
    }
  }
  return chapters
}

function detectMaxDecayStage(encodedChapter: unknown): number {
  if (encodedChapter === null || typeof encodedChapter !== 'object') return 0
  let maxStage = 0
  const visitRuns = (runs: unknown): void => {
    if (!Array.isArray(runs)) return
    for (const run of runs) {
      if (run !== null && typeof run === 'object') {
        const stage = (run as Record<string, unknown>)['decayStage']
        if (typeof stage === 'number' && Number.isInteger(stage) && stage > maxStage) {
          maxStage = stage
        }
      }
    }
  }
  const visitBlocks = (blocks: unknown): void => {
    if (!Array.isArray(blocks)) return
    for (const block of blocks) {
      if (block !== null && typeof block === 'object') {
        visitRuns((block as Record<string, unknown>)['runs'])
      }
    }
  }
  const obj = encodedChapter as Record<string, unknown>
  visitBlocks(obj['blocks'])
  const mods = obj['mods']
  if (Array.isArray(mods)) {
    for (const mod of mods) {
      if (mod !== null && typeof mod === 'object') {
        visitBlocks((mod as Record<string, unknown>)['blocks'])
      }
    }
  }
  return maxStage
}

function emptyLint(): StudioPayload['lint'] {
  return {
    diagnostics: [],
    errorsCount: 0,
    warningsCount: 0,
    matrix: {
      theoreticalVariants: 0,
      variantsChecked: 0,
      skippedExcluded: 0,
      durationMs: 0,
    },
    cardCosts: [],
    localGroupsChecked: 0,
  }
}

function normalizeLint(report: ChapterLintReport | undefined): StudioPayload['lint'] {
  if (report === undefined) return emptyLint()
  return {
    diagnostics: report.diagnostics,
    errorsCount: report.errors.length,
    warningsCount: report.warnings.length,
    matrix: report.matrix,
    cardCosts: report.cardCosts,
    localGroupsChecked: report.localGroupsChecked,
  }
}

export function buildStudioPayload(bookDir: string, requestedChapterId?: string, localDemo = false): StudioPayload {
  const rootDir = resolveStudioBookDir(bookDir)
  const builtAtMs = Date.now()
  const demo = localDemo ? previewDemo(rootDir, requestedChapterId) : null
  const chapters = demo ? demo.chapters : discoverStudioChapters(rootDir)
  const selectedChapter =
    requestedChapterId !== undefined && chapters.includes(requestedChapterId)
      ? requestedChapterId
      : (chapters[0] ?? 'ch01')

  const loaded = demo?.loaded ?? loadBook(rootDir)
  if (loaded.book === null || loaded.deck === null || loaded.errors.length > 0) {
    return {
      bookId: loaded.book?.id ?? 'unknown',
      title: loaded.book?.title[loaded.book.defaultLocale] ?? loaded.book?.id ?? 'Студия',
      defaultLocale: loaded.book?.defaultLocale ?? 'ru',
      locales: loaded.book?.locales ?? ['ru'],
      contentVersion: loaded.book?.contentVersion ?? 1,
      chapters,
      chapterId: selectedChapter,
      deck: loaded.deck ?? { format: 1, availableByPart: {}, cards: [] },
      laws: loaded.laws?.laws ?? [],
      glossary: null,
      chapter: null,
      compileErrors: loaded.errors.map(formatYamlError),
      lint: emptyLint(),
      maxDecayStage: 0,
      builtAtMs,
    }
  }

  const glossaryRes = createGlossaryTable(loaded.glossary)
  const resolvedGlossary =
    glossaryRes.table !== null ? toResolvedGlossaryTable(glossaryRes.table) : null

  const pipeline = demo?.pipeline ?? runChapterPipeline({
    bookDir: rootDir,
    chapterId: selectedChapter,
    target: 'text',
  })

  const encodedChapter =
    pipeline.chapter !== null ? (JSON.parse(encodeCompiledChapter(pipeline.chapter)) as unknown) : null
  const compileErrors =
    pipeline.chapter === null ? [...glossaryRes.errors, ...pipeline.errors] : glossaryRes.errors

  return {
    bookId: loaded.book.id,
    title: loaded.book.title[loaded.book.defaultLocale] ?? loaded.book.id,
    defaultLocale: loaded.book.defaultLocale,
    locales: loaded.book.locales,
    contentVersion: loaded.book.contentVersion,
    chapters,
    chapterId: pipeline.chapter?.chapterId ?? selectedChapter,
    deck: loaded.deck,
    laws: loaded.laws?.laws ?? [],
    glossary: resolvedGlossary,
    translations: serializeTranslations(pipeline.translations),
    chapter: encodedChapter,
    compileErrors,
    lint: normalizeLint(pipeline.lintReport),
    maxDecayStage: detectMaxDecayStage(encodedChapter),
    builtAtMs,
  }
}

export function writeStudioSnapshot(bookDir: string, outFile: string, chapterId?: string): StudioPayload {
  const payload = buildStudioPayload(bookDir, chapterId)
  const absOut = resolve(outFile)
  mkdirSync(dirname(absOut), { recursive: true })
  writeFileSync(absOut, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
  return payload
}
