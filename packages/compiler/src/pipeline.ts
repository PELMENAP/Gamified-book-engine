import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve as resolvePath } from 'node:path'
import { createResolvedChapter, resolve } from '@gbe/core'
import type { CompiledChapter } from '@gbe/format'
import { checkReleaseBlockIds, formatBlockIdError } from './block-ids.ts'
import { loadBook } from './book-loader.ts'
import { createExprSymbols } from './expr-compile.ts'
import { createGlossaryTable, toResolvedGlossaryTable } from './glossary.ts'
import { lintChapter } from './lint.ts'
import { formatLintDiagnostic } from './lint-types.ts'
import type { ChapterLintReport } from './lint-types.ts'
import { compileChapter, formatCompileError } from './merge.ts'
import type { SourceFile } from './parser.ts'
import { buildSnapshot, renderChapterText } from './text-output.ts'
import type { SnapshotOptions } from './text-output.ts'
import { loadTombstones } from './tombstones.ts'
import { formatYamlError } from './yaml-errors.ts'

export type PipelineStage = 'parse' | 'merge' | 'validate' | 'lint' | 'build'
export type PipelineTarget = 'text' | 'encrypt'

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
  errors: string[]
}

interface DiscoveredChapter {
  chapterId: string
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
    if (entry.isDirectory()) continue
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

export function runChapterPipeline(options: ChapterPipelineOptions): ChapterPipelineResult {
  const stages: PipelineStage[] = []
  const rootDir = resolvePath(options.bookDir)

  stages.push('parse')
  if (!existsSync(rootDir)) {
    return { stages, chapter: null, output: null, lintDiagnostics: [], errors: [`book directory not found: ${options.bookDir}`] }
  }

  const loaded = loadBook(rootDir)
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

  const chapters = discoverChapters(rootDir)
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
  const glossaryResult = createGlossaryTable(loaded.glossary)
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

  const merged = compileChapter({
    chapterId: selected.chapterId,
    contentVersion: loaded.book.contentVersion,
    scenes,
    layers,
    symbols,
    speakers,
    themes,
    glossary,
  })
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
  const lintReport = lintChapter({
    chapter,
    deck: loaded.deck,
    laws: loaded.laws?.laws ?? [],
    defaultLocale: loaded.book.defaultLocale,
    glossary: resolvedGlossary,
    ...(merged.sourceMap !== undefined ? { sourceMap: merged.sourceMap } : {}),
  })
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
      output: null,
      lintDiagnostics,
      lintReport,
      errors: ['target encrypt is not implemented yet; see task 4.3'],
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
  resolve(chapter, snapshotResult.snapshot, out, resolvedGlossary)
  return {
    stages,
    chapter,
    output: renderChapterText(out),
    lintDiagnostics,
    lintReport,
    errors: [],
  }
}
