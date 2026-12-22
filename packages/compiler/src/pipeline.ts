import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve as resolvePath } from 'node:path'
import { createResolvedChapter, resolve, type ChapterTranslations } from '@gbe/core'
import { MAX_CARDS, type CompiledChapter, type Interrogation, type ReaderCardHint } from '@gbe/format'
import { lintInterrogations } from './interrogations.ts'
import { compilePortrait, extractPortraitFiles, type PortraitSource } from './portrait.ts'
import { checkReleaseBlockIds, formatBlockIdError } from './block-ids.ts'
import { loadBook } from './book-loader.ts'
import type { LoadedBook } from './book-loader.ts'
import { createExprSymbols } from './expr-compile.ts'
import { createGlossaryTable, toResolvedGlossaryTable, type GlossaryTable } from './glossary.ts'
import { lintChapter } from './lint.ts'
import { lintCopyReactions } from './lint-dataflow.ts'
import { formatLintDiagnostic } from './lint-types.ts'
import type { ChapterLintReport } from './lint-types.ts'
import { compileEncryptedChapter, type CompiledLock } from './locks.ts'
import { formatCompileError } from './merge.ts'
import { compilePreviewChapter } from './preview-chapter.ts'
import { compilePrintTranslations, compileStaticChapter, missingPrintReplacement } from './static-chapter.ts'
import type { SourceFile } from './parser.ts'
import { buildSnapshot, renderChapterText } from './text-output.ts'
import type { SnapshotOptions } from './text-output.ts'
import { loadTombstones } from './tombstones.ts'
import { loadChapterTranslations } from './translations.ts'
import { formatPreviewError, validateCardPreviews } from './previews.ts'
import { formatYamlError } from './yaml-errors.ts'
import { validateGlossaryEntry } from './yaml-validate.ts'

export type PipelineStage = 'parse' | 'merge' | 'validate' | 'lint' | 'build'
export type PipelineTarget = 'text' | 'encrypt' | 'print' | 'epub'

export interface ChapterPipelineOptions {
  bookDir: string
  chapterId?: string
  target: PipelineTarget
  release?: boolean
  strict?: boolean
  snapshot?: SnapshotOptions
}

export interface ChapterPipelineResult {
  stages: PipelineStage[]
  chapter: CompiledChapter | null
  output: string | null
  lintDiagnostics: string[]
  lintReport?: ChapterLintReport
  translations?: ChapterTranslations
  errors: string[]
}

interface DiscoveredChapter {
  chapterId: string
  partId: string
  relDir: string
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function discoverChapters(rootDir: string): DiscoveredChapter[] {
  const partsDir = join(rootDir, 'parts')
  if (!existsSync(partsDir)) return []
  const found: DiscoveredChapter[] = []
  const partEntries = readdirSync(partsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name !== 'notes')
    .sort((a, b) => compareStrings(a.name, b.name))
  for (const partEntry of partEntries) {
    const partPath = join(partsDir, partEntry.name)
    const chapterEntries = readdirSync(partPath, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name !== 'notes')
      .sort((a, b) => compareStrings(a.name, b.name))
    for (const chapterEntry of chapterEntries) {
      found.push({
        chapterId: chapterEntry.name,
        partId: partEntry.name,
        relDir: `parts/${partEntry.name}/${chapterEntry.name}`,
      })
    }
  }
  return found
}

function collectChapterFiles(rootDir: string, relDir: string): { scenes: SourceFile[]; layers: SourceFile[] } {
  const dir = join(rootDir, relDir)
  const scenes: SourceFile[] = []
  const layers: SourceFile[] = []
  const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => compareStrings(a.name, b.name))
  for (const entry of entries) {
    if (!entry.isFile()) continue
    if (!entry.name.endsWith('.bmd')) continue
    const relFile = `${relDir}/${entry.name}`
    const source = readFileSync(join(dir, entry.name), 'utf8')
    const dotCount = entry.name.split('.').length - 1
    if (dotCount === 1) scenes.push({ file: relFile, source })
    else layers.push({ file: relFile, source })
  }
  return { scenes, layers }
}

function maxBlockIndex(chapter: CompiledChapter): number {
  let max = -1
  for (const block of chapter.blocks) {
    if (block.index > max) max = block.index
  }
  for (const mod of chapter.mods) {
    for (const block of mod.blocks ?? []) {
      if (block.index > max) max = block.index
    }
  }
  return max
}

export function previewDemo(bookDir: string) {
  const root = resolvePath(bookDir)
  const demo = join(root, 'demo')
  if (!lstatSync(demo, { throwIfNoEntry: false })?.isDirectory()) throw new Error('Missing local demo')
  const loaded = loadBook(root)
  const glossary = join(demo, 'glossary')
  if (lstatSync(glossary, { throwIfNoEntry: false })?.isDirectory()) {
    const entries = readdirSync(glossary, { withFileTypes: true })
      .filter(entry => entry.isFile() && entry.name.endsWith('.yaml'))
      .sort((a, b) => compareStrings(a.name, b.name))
    for (const entry of entries) {
      const source = readFileSync(join(glossary, entry.name), 'utf8')
      const result = validateGlossaryEntry(source, 'demo/glossary/' + entry.name)
      loaded.errors.push(...result.errors)
      if (result.value) {
        const index = loaded.glossary.findIndex(word => word.word === result.value?.word)
        if (index >= 0) loaded.glossary[index] = result.value
        else loaded.glossary.push(result.value)
      }
    }
  }
  const { scenes } = collectChapterFiles(root, 'demo')
  const header = scenes[0]?.source.match(/^::scene\{[^}\r\n]*?\bid=(ch\d{2})\.s\d{2}\b/m)
  const chapterId = header?.[1] ?? 'ch01'
  const partId = loaded.book?.parts[0] ?? '01'
  const pipeline = runLoadedChapter(
    { bookDir: root, chapterId, target: 'text' }, loaded, [{ chapterId, partId, relDir: 'demo' }],
  )
  return { loaded, pipeline, chapterId }
}

export function runChapterPipeline(options: ChapterPipelineOptions): ChapterPipelineResult {
  const rootDir = resolvePath(options.bookDir)
  if (!existsSync(rootDir)) {
    return { stages: ['parse'], chapter: null, output: null, lintDiagnostics: [], errors: [`book directory not found: ${options.bookDir}`] }
  }
  return runLoadedChapter(options, loadBook(rootDir), discoverChapters(rootDir))
}

function collectPortraitFiles(rootDir: string): SourceFile[] {
  const found = readdirSync(rootDir, { withFileTypes: true })
    .some(entry => entry.name === 'portrait' && entry.isDirectory())
  if (!found) return []
  const files = collectChapterFiles(rootDir, 'portrait')
  return [...files.scenes, ...files.layers].sort((a, b) => compareStrings(a.file, b.file))
}

export function compileEncryptedBook(bookDir: string, strict: boolean, printSources?: Map<string, CompiledChapter>) {
  const rootDir = resolvePath(bookDir)
  const loaded = loadBook(rootDir)
  const { book, deck } = loaded
  if (loaded.errors.length || !book || !deck) throw new Error('Invalid book metadata')
  if (deck.cards.length > MAX_CARDS) throw new Error('Too many cards')
  const { previews, errors } = validateCardPreviews(rootDir, deck)
  const legacy = !lstatSync(join(rootDir, 'previews'), { throwIfNoEntry: false })
  const error = errors.find(item => !legacy || item.code !== 'missing-preview')
  if (error) throw new Error(formatPreviewError(error))
  const { table: glossary } = createGlossaryTable(loaded.glossary)
  if (!glossary) throw new Error('Invalid glossary metadata')
  const discovered = discoverChapters(rootDir)
  const chapters: {
    chapter: CompiledChapter
    locks: CompiledLock[]
    interrogations: Interrogation[]
    cardHints: ReaderCardHint[]
  }[] = []
  const seen = new Set<string>()
  const lockIds = new Set<string>()
  const translations = new Map<string, ChapterTranslations>()
  const portraits: PortraitSource[] = extractPortraitFiles(collectPortraitFiles(rootDir))
  for (const partId of book.parts) {
    const part = loaded.parts.find((item) => item.id === partId)
    if (!part) throw new Error('Missing part metadata')
    for (const chapterId of part.chapters) {
      const matches = discovered.filter((item) => item.chapterId === chapterId)
      if (seen.has(chapterId) || matches.length !== 1 || matches[0]?.partId !== partId) {
        throw new Error('Missing or ambiguous chapter')
      }
      seen.add(chapterId)
      const locks: CompiledLock[] = []
      const interrogations: Interrogation[] = []
      const result = runLoadedChapter(
        { bookDir, chapterId, target: 'encrypt', strict }, loaded, matches, locks, glossary, interrogations, portraits,
        printSources,
      )
      if (result.errors.length || !result.chapter || !result.lintReport) throw new Error('Chapter compilation failed')
      if (result.translations?.size) translations.set(chapterId, result.translations)
      for (const { lockId } of locks) {
        if (lockIds.has(lockId)) throw new Error('Duplicate lock id')
        lockIds.add(lockId)
      }
      const costs = new Map(result.lintReport.cardCosts.map(({ cardId, ...cost }) => [cardId, cost]))
      const cardHints = deck.cards.map(({ id, affectsText }) => {
        const hint: ReaderCardHint = { cardId: id }
        const preview = previews.get(id)
        const cost = costs.get(id)
        if (preview !== undefined) hint.preview = preview
        if (cost) hint.cost = cost
        else if (affectsText) throw new Error('Missing card cost')
        return hint
      })
      chapters.push({ chapter: result.chapter, locks, interrogations, cardHints })
    }
  }
  if (!chapters.length) throw new Error('No chapters declared')
  const copyError = lintCopyReactions(chapters.flatMap(({ chapter, locks }) => [
    { chapter }, ...locks.map(({ payload }) => ({ chapter: payload })),
  ]))
  if (copyError) throw new Error(formatLintDiagnostic(copyError))
  lintInterrogations(chapters, deck, loaded.laws?.laws ?? [], book.defaultLocale, glossary)
  const portrait = compilePortrait(portraits, chapters, loaded.themes?.themes ?? [])
  return { book, deck, parts: loaded.parts, laws: loaded.laws?.laws ?? [], chapters, glossary, portrait, translations }
}

function runLoadedChapter(
  options: ChapterPipelineOptions, loaded: LoadedBook, chapters: DiscoveredChapter[], locks?: CompiledLock[],
  sharedGlossary?: GlossaryTable,
  interrogations?: Interrogation[],
  portraits?: PortraitSource[],
  printSources?: Map<string, CompiledChapter>,
): ChapterPipelineResult {
  const rootDir = loaded.root
  const stages: PipelineStage[] = ['parse']
  if (loaded.errors.length > 0 || loaded.book === null) {
    return {
      stages,
      chapter: null,
      output: null,
      lintDiagnostics: [],
      errors: loaded.errors.map(formatYamlError),
    }
  }
  if (loaded.deck === null) {
    return { stages, chapter: null, output: null, lintDiagnostics: [], errors: ['missing deck.yaml'] }
  }

  const selected =
    options.chapterId !== undefined
      ? chapters.find((item) => item.chapterId === options.chapterId)
      : chapters[0]

  if (selected === undefined) {
    const message =
      options.chapterId !== undefined
        ? `chapter "${options.chapterId}" not found under ${options.bookDir}/parts`
        : `no chapters found under ${options.bookDir}/parts`
    return { stages, chapter: null, output: null, lintDiagnostics: [], errors: [message] }
  }

  const { scenes, layers } = collectChapterFiles(rootDir, selected.relDir)
  const staticTarget = options.target === 'print' || options.target === 'epub'
  const lastPart = loaded.book.parts.at(-1)
  const isFinal = loaded.parts.find(part => part.id === lastPart)?.chapters.at(-1) === selected.chapterId
  const includePrint = !staticTarget && loaded.book.locales.length > 1
  const portraitFiles = (staticTarget || includePrint) && isFinal && selected.relDir !== 'demo'
    ? collectPortraitFiles(rootDir)
    : []
  if (staticTarget) scenes.push(...portraitFiles)
  if (scenes.length === 0) {
    return {
      stages,
      chapter: null,
      output: null,
      lintDiagnostics: [],
      errors: [`no scene .bmd files found in ${selected.relDir}`],
    }
  }

  stages.push('merge')
  const speakers = new Map<string, number>()
  for (let i = 0; i < loaded.characters.length; i++) {
    const character = loaded.characters[i]
    if (character !== undefined) speakers.set(character.id, i)
  }
  const themes = new Map<string, number>()
  const themeList = loaded.themes?.themes ?? []
  for (let i = 0; i < themeList.length; i++) {
    const theme = themeList[i]
    if (theme !== undefined) themes.set(theme.id, i)
  }
  const symbols = createExprSymbols(
    loaded.deck.cards.map((card) => card.id),
    loaded.laws?.laws ?? [],
  )
  const glossaryResult = sharedGlossary ? { table: sharedGlossary, errors: [] } : createGlossaryTable(loaded.glossary)
  if (glossaryResult.table === null || glossaryResult.errors.length > 0) {
    return {
      stages,
      chapter: null,
      output: null,
      lintDiagnostics: [],
      errors: glossaryResult.errors,
    }
  }
  const glossary = glossaryResult.table

  const input = {
    chapterId: selected.chapterId,
    contentVersion: loaded.book.contentVersion,
    scenes,
    layers,
    symbols,
    speakers,
    themes,
    glossary,
    rejectLocks: options.target === 'encrypt',
  }
  const merged = staticTarget
    ? compileStaticChapter(input)
    : locks ? compileEncryptedChapter(input, locks, interrogations, portraits) : compilePreviewChapter(input)
  if (merged.chapter === null || merged.errors.length > 0) {
    return {
      stages,
      chapter: null,
      output: null,
      lintDiagnostics: [],
      errors: merged.errors.map(formatCompileError),
    }
  }
  const chapter = merged.chapter

  stages.push('validate')
  if (options.release === true) {
    const tombstones = loadTombstones(rootDir)
    if (tombstones.errors.length > 0) {
      return {
        stages,
        chapter,
        output: null,
        lintDiagnostics: [],
        errors: tombstones.errors.map(formatYamlError),
      }
    }
    const check = checkReleaseBlockIds(scenes, tombstones.ids)
    if (check.errors.length > 0) {
      return {
        stages,
        chapter,
        output: null,
        lintDiagnostics: [],
        errors: check.errors.map(formatBlockIdError),
      }
    }
  }

  stages.push('lint')
  const resolvedGlossary = toResolvedGlossaryTable(
    glossary,
    options.snapshot?.glossaryStage === undefined ? selected.chapterId : undefined,
  )
  const lintOptions = {
    deck: loaded.deck,
    laws: loaded.laws?.laws ?? [],
    defaultLocale: loaded.book.defaultLocale,
    glossary: resolvedGlossary,
  }
  const lintReport = lintChapter({
    ...lintOptions,
    chapter,
    ...(merged.sourceMap !== undefined ? { sourceMap: merged.sourceMap } : {}),
  })
  const copyError = lintCopyReactions([{ chapter, ...(merged.sourceMap ? { sourceMap: merged.sourceMap } : {}) }])
  if (copyError) {
    lintReport.diagnostics.push(copyError)
    lintReport.errors.push(copyError)
  }
  for (const lock of locks ?? []) {
    const report = lintChapter({ ...lintOptions, chapter: lock.payload })
    if (report.errors.length || (options.strict && report.warnings.length)) throw new Error('Invalid lock content')
  }
  let printChapter: CompiledChapter | undefined
  if (includePrint) {
    const sources = [...scenes, ...portraitFiles]
    if (sources.some(file => file.source.includes('::print'))) {
      const printed = compilePrintTranslations({ ...input, scenes: sources })
      if (!printed.chapter || printed.errors.length) {
        return {
          stages, chapter, output: null, lintDiagnostics: [], errors: printed.errors.map(formatCompileError),
        }
      }
      printChapter = printed.chapter
      printSources?.set(chapter.chapterId, printChapter)
    }
  }
  const { translations, diagnostics } = loadChapterTranslations(
    rootDir, loaded.book, chapter, merged.sourceMap, printChapter,
  )
  for (const diagnostic of diagnostics) {
    lintReport.diagnostics.push(diagnostic)
    if (diagnostic.severity === 'error') lintReport.errors.push(diagnostic)
    else lintReport.warnings.push(diagnostic)
  }
  const lintDiagnostics = lintReport.diagnostics.map(formatLintDiagnostic)
  const lintFailed = lintReport.errors.length > 0 || (options.strict === true && lintReport.warnings.length > 0)
  if (lintFailed) {
    return {
      stages,
      chapter,
      output: null,
      lintDiagnostics,
      lintReport,
      errors: lintDiagnostics,
    }
  }

  stages.push('build')
  if (options.target === 'encrypt') {
    return {
      stages,
      chapter,
      ...(translations.size ? { translations } : {}),
      output: null,
      lintDiagnostics,
      lintReport,
      errors: [],
    }
  }

  const snapshotResult = buildSnapshot(
    {
      ...options.snapshot,
      defaultLocale: loaded.book.defaultLocale,
      decayLength: maxBlockIndex(chapter) + 1,
    },
    loaded.deck,
    loaded.laws?.laws ?? [],
  )
  if (snapshotResult.snapshot === null || snapshotResult.errors.length > 0) {
    return { stages, chapter, output: null, lintDiagnostics, lintReport, errors: snapshotResult.errors }
  }

  const out = createResolvedChapter()
  resolve(chapter, snapshotResult.snapshot, out, resolvedGlossary, translations)
  if (staticTarget) {
    const missing = missingPrintReplacement(chapter, out)
    if (missing) return { stages, chapter, output: null, lintDiagnostics, lintReport, errors: [formatCompileError(missing)] }
  }
  return {
    stages,
    chapter,
    output: renderChapterText(out),
    ...(translations.size ? { translations } : {}),
    lintDiagnostics,
    lintReport,
    errors: [],
  }
}
