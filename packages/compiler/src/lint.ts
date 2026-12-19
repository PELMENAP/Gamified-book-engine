import type { ResolvedGlossaryTable } from '@gbe/core'
import type { CompiledChapter, DeckSource, LawSource, ThemeSource } from '@gbe/format'
import { runDataflowLint } from './lint-dataflow.ts'
import type { FactSourceEntry, PortraitCheckEntry } from './lint-dataflow.ts'
import { runLocalLint } from './lint-local.ts'
import { runMatrixLint } from './lint-matrix.ts'
import { compareLintDiagnostics } from './lint-types.ts'
import type { BookLintReport, ChapterLintReport, ChapterSourceMap, LintDiagnostic } from './lint-types.ts'

export interface LintChapterInput {
  chapter: CompiledChapter
  deck: DeckSource
  laws: readonly LawSource[]
  defaultLocale: string
  glossary?: ResolvedGlossaryTable
  sourceMap?: ChapterSourceMap
  maxMatrixVariants?: number
}

export interface LintBookChapterInput {
  chapter: CompiledChapter
  glossary?: ResolvedGlossaryTable
  sourceMap?: ChapterSourceMap
  factSources?: readonly FactSourceEntry[]
  portraitChecks?: readonly PortraitCheckEntry[]
}

export interface LintBookInput {
  chapters: readonly LintBookChapterInput[]
  deck: DeckSource
  laws: readonly LawSource[]
  themes?: readonly ThemeSource[]
  defaultLocale: string
  reproachPatterns?: readonly RegExp[]
  maxMatrixVariants?: number
}

export function lintChapter(input: LintChapterInput): ChapterLintReport {
  const seen = new Set<string>()
  const diagnostics: LintDiagnostic[] = []

  const matrixOptions = {
    chapter: input.chapter,
    deck: input.deck,
    laws: input.laws,
    defaultLocale: input.defaultLocale,
    ...(input.glossary !== undefined ? { glossary: input.glossary } : {}),
    ...(input.sourceMap !== undefined ? { sourceMap: input.sourceMap } : {}),
    ...(input.maxMatrixVariants !== undefined ? { maxVariants: input.maxMatrixVariants } : {}),
  }
  const matrixResult = runMatrixLint(matrixOptions, seen, diagnostics)

  const localOptions = {
    chapter: input.chapter,
    deck: input.deck,
    laws: input.laws,
    defaultLocale: input.defaultLocale,
    ...(input.glossary !== undefined ? { glossary: input.glossary } : {}),
    ...(input.sourceMap !== undefined ? { sourceMap: input.sourceMap } : {}),
  }
  const localGroupsChecked = runLocalLint(localOptions, seen, diagnostics)

  diagnostics.sort(compareLintDiagnostics)
  return {
    chapterId: input.chapter.chapterId,
    diagnostics,
    errors: diagnostics.filter((d) => d.severity === 'error'),
    warnings: diagnostics.filter((d) => d.severity === 'warning'),
    matrix: matrixResult.stats,
    cardCosts: matrixResult.cardCosts,
    localGroupsChecked,
  }
}

export function lintBook(input: LintBookInput): BookLintReport {
  const chapters: ChapterLintReport[] = []
  const diagnostics: LintDiagnostic[] = []
  const cardCoverage: Record<string, string[]> = {}
  for (const card of input.deck.cards) {
    if (card.affectsText) cardCoverage[card.id] = []
  }

  for (const item of input.chapters) {
    const report = lintChapter({
      chapter: item.chapter,
      deck: input.deck,
      laws: input.laws,
      defaultLocale: input.defaultLocale,
      ...(item.glossary !== undefined ? { glossary: item.glossary } : {}),
      ...(item.sourceMap !== undefined ? { sourceMap: item.sourceMap } : {}),
      ...(input.maxMatrixVariants !== undefined ? { maxMatrixVariants: input.maxMatrixVariants } : {}),
    })
    chapters.push(report)
    diagnostics.push(...report.diagnostics)
    for (const cost of report.cardCosts) {
      if (cost.covered) {
        const list = cardCoverage[cost.cardId]
        if (list !== undefined) list.push(item.chapter.chapterId)
      }
    }
  }

  const seen = new Set<string>()
  const dataflowDiagnostics: LintDiagnostic[] = []
  runDataflowLint(
    {
      chapters: input.chapters.map((item) => ({
        chapter: item.chapter,
        ...(item.sourceMap !== undefined ? { sourceMap: item.sourceMap } : {}),
        ...(item.factSources !== undefined ? { factSources: item.factSources } : {}),
        ...(item.portraitChecks !== undefined ? { portraitChecks: item.portraitChecks } : {}),
      })),
      ...(input.themes !== undefined ? { themes: input.themes } : {}),
      ...(input.reproachPatterns !== undefined ? { reproachPatterns: input.reproachPatterns } : {}),
    },
    seen,
    dataflowDiagnostics,
  )
  diagnostics.push(...dataflowDiagnostics)
  diagnostics.sort(compareLintDiagnostics)

  return {
    chapters,
    diagnostics,
    errors: diagnostics.filter((d) => d.severity === 'error'),
    warnings: diagnostics.filter((d) => d.severity === 'warning'),
    cardCoverage,
  }
}
