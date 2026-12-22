import type { Position } from './ast.ts'
import { formatPosition } from './errors.ts'

export type LintSeverity = 'error' | 'warning'

export type LintCode =
  | 'missing-core'
  | 'empty-scene'
  | 'broken-dialogue'
  | 'space-before-punct'
  | 'double-punct'
  | 'missing-space-after-sentence'
  | 'empty-dialogue-dash'
  | 'matrix-cap'
  | 'pairwise-fallback'
  | 'missing-fact-source'
  | 'unset-fact-fallback'
  | 'missing-seen-source'
  | 'sensitive-reproach'
  | 'copy-reaction-limit'
  | 'invalid-translation'
  | 'stale-translation'
  | 'missing-translation'
  | 'mod-conflict'
  | 'missing-target'
  | 'core-remove'
  | 'core-replace'
  | 'time-modifies-core'
  | 'compile-error'

export interface LintDiagnostic {
  severity: LintSeverity
  code: LintCode
  message: string
  pos: Position
  blockId?: string
  sceneId?: string
  variant?: string
}

export interface ChapterSourceMap {
  blockPos: ReadonlyMap<string, Position>
  scenePos: ReadonlyMap<string, Position>
  modPos: readonly Position[]
}

export interface CardCostEntry {
  cardId: string
  addedWords: number
  removedWords: number
  netWords: number
  covered: boolean
}

export interface MatrixStats {
  theoreticalVariants: number
  variantsChecked: number
  skippedExcluded: number
  durationMs: number
}

export interface ChapterLintReport {
  chapterId: string
  diagnostics: LintDiagnostic[]
  errors: LintDiagnostic[]
  warnings: LintDiagnostic[]
  matrix: MatrixStats
  cardCosts: CardCostEntry[]
  localGroupsChecked: number
}

export interface BookLintReport {
  chapters: ChapterLintReport[]
  diagnostics: LintDiagnostic[]
  errors: LintDiagnostic[]
  warnings: LintDiagnostic[]
  cardCoverage: Record<string, string[]>
}

export function formatLintDiagnostic(diagnostic: LintDiagnostic): string {
  return `${formatPosition(diagnostic.pos)}: [${diagnostic.severity}/${diagnostic.code}] ${diagnostic.message}`
}

export function compareLintDiagnostics(a: LintDiagnostic, b: LintDiagnostic): number {
  if (a.pos.file !== b.pos.file) return a.pos.file < b.pos.file ? -1 : 1
  if (a.pos.line !== b.pos.line) return a.pos.line - b.pos.line
  if (a.pos.col !== b.pos.col) return a.pos.col - b.pos.col
  if (a.severity !== b.severity) return a.severity === 'error' ? -1 : 1
  return a.code < b.code ? -1 : a.code > b.code ? 1 : 0
}

export function defaultPosition(chapterId: string): Position {
  return { file: chapterId, line: 1, col: 1 }
}

export function addUniqueDiagnostic(seen: Set<string>, out: LintDiagnostic[], diagnostic: LintDiagnostic): void {
  const key = `${diagnostic.code}\0${diagnostic.pos.file}\0${diagnostic.pos.line}\0${diagnostic.pos.col}\0${diagnostic.blockId ?? ''}\0${diagnostic.sceneId ?? ''}`
  if (seen.has(key)) return
  seen.add(key)
  out.push(diagnostic)
}
