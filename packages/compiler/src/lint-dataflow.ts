import { OP_COPIED, OP_COUNT, OP_FACT, OP_FACT_EQ, OP_OPERANDS, OP_SEEN } from '@gbe/format'
import type { Block, CompiledChapter, ThemeSource } from '@gbe/format'
import type { Position } from './ast.ts'
import { addUniqueDiagnostic, defaultPosition } from './lint-types.ts'
import type { ChapterSourceMap, LintDiagnostic } from './lint-types.ts'

export interface FactSourceEntry {
  factId: string
  blockId?: string
  pos?: Position
}

export interface PortraitCheckEntry {
  blockId: string
  themeIds: readonly string[]
  text: string
  pos: Position
}

export interface DataflowChapterInput {
  chapter: CompiledChapter
  sourceMap?: ChapterSourceMap
  factSources?: readonly FactSourceEntry[]
  portraitChecks?: readonly PortraitCheckEntry[]
}

export interface DataflowLintOptions {
  chapters: readonly DataflowChapterInput[]
  themes?: readonly ThemeSource[]
  reproachPatterns?: readonly RegExp[]
}

export const DEFAULT_REPROACH_PATTERNS: readonly RegExp[] = [
  /виноват/iu,
  /стыд/iu,
  /позор/iu,
  /ваша\s+ошибка/iu,
  /ты\s+провалил/iu,
  /твоя\s+вина/iu,
]

interface ExprRead {
  kind: 'seen' | 'fact' | 'factEq'
  id: string
}

function collectExprReads(chapter: CompiledChapter, exprRef: number, out: ExprRead[]): void {
  const expr = chapter.exprs[exprRef]
  if (expr === undefined) return
  let ip = 0
  while (ip < expr.length) {
    const op = expr[ip]
    ip++
    if (op === undefined || op <= 0 || op >= OP_COUNT) break
    const operands = OP_OPERANDS[op] ?? 0
    if (ip + operands > expr.length) break
    if (op === OP_SEEN) {
      const id = chapter.strings[expr[ip] ?? -1]
      if (id !== undefined) out.push({ kind: 'seen', id })
    } else if (op === OP_FACT || op === OP_FACT_EQ) {
      const id = chapter.strings[expr[ip] ?? -1]
      if (id !== undefined) out.push({ kind: op === OP_FACT ? 'fact' : 'factEq', id })
    }
    ip += operands
  }
}

function blockHasFactReads(chapter: CompiledChapter, block: Block): { factReads: ExprRead[]; hasFallback: boolean } {
  const factReads: ExprRead[] = []
  let hasFallback = false
  for (const run of block.runs) {
    if (run.when === undefined) {
      const text = chapter.strings[run.text] ?? ''
      if (text.trim().length > 0) hasFallback = true
      continue
    }
    const reads: ExprRead[] = []
    collectExprReads(chapter, run.when, reads)
    const runFacts = reads.filter((r) => r.kind === 'fact' || r.kind === 'factEq')
    if (runFacts.length === 0) {
      const text = chapter.strings[run.text] ?? ''
      if (text.trim().length > 0) hasFallback = true
    } else {
      for (const item of runFacts) factReads.push(item)
    }
  }
  return { factReads, hasFallback }
}

const MAX_COPY_REACTIONS = 3

function readsCopy(expr: Int16Array): boolean {
  for (let ip = 0; ip < expr.length;) {
    const op = expr[ip++]
    if (op === OP_COPIED) return true
    if (op === undefined || op <= 0 || op >= OP_COUNT) return false
    ip += OP_OPERANDS[op] ?? 0
  }
  return false
}

export function lintCopyReactions(chapters: readonly DataflowChapterInput[]): LintDiagnostic | null {
  let total = 0
  for (const { chapter, sourceMap } of chapters) {
    const predicates = chapter.exprs.map(readsCopy)
    if (!predicates.includes(true)) continue
    const report = (blockId: string): LintDiagnostic => ({
      severity: 'error',
      code: 'copy-reaction-limit',
      blockId,
      pos: sourceMap?.blockPos.get(blockId) ?? defaultPosition(chapter.chapterId),
      message: 'A book may contain at most three reactions to copying',
    })
    function count(block: Block) {
      const reactions = new Set<number>()
      for (const { when } of block.runs) {
        if (when !== undefined && predicates[when]) reactions.add(when)
      }
      total += reactions.size
      return total > MAX_COPY_REACTIONS
    }
    for (const block of chapter.blocks) if (count(block)) return report(block.id)
    for (const mod of chapter.mods) {
      if (predicates[mod.when] && ++total > MAX_COPY_REACTIONS) return report(mod.target)
      for (const block of mod.blocks ?? []) if (count(block)) return report(block.id)
    }
  }
  return null
}

export function runDataflowLint(
  options: DataflowLintOptions,
  seen: Set<string>,
  diagnostics: LintDiagnostic[],
): void {
  const copyError = lintCopyReactions(options.chapters)
  if (copyError) addUniqueDiagnostic(seen, diagnostics, copyError)
  const knownBlocks = new Map<string, { chapterIdx: number; blockIdx: number }>()
  const knownFacts = new Map<string, { chapterIdx: number; blockIdx: number }>()
  const sensitiveThemes = new Set<string>()
  for (const theme of options.themes ?? []) {
    if (theme.sensitive) sensitiveThemes.add(theme.id)
  }
  const reproachPatterns = options.reproachPatterns ?? DEFAULT_REPROACH_PATTERNS

  for (let chapterIdx = 0; chapterIdx < options.chapters.length; chapterIdx++) {
    const entry = options.chapters[chapterIdx]
    if (entry === undefined) continue
    const { chapter, sourceMap } = entry
    const fallback = defaultPosition(chapter.chapterId)

    const blockOrder = new Map<string, number>()
    for (let i = 0; i < chapter.blocks.length; i++) {
      const block = chapter.blocks[i]
      if (block !== undefined) blockOrder.set(block.id, i)
    }

    const localFactSources = new Map<string, number>()
    for (const source of entry.factSources ?? []) {
      const order = source.blockId !== undefined ? (blockOrder.get(source.blockId) ?? -1) : -1
      const existing = localFactSources.get(source.factId)
      if (existing === undefined || order < existing) localFactSources.set(source.factId, order)
    }

    for (let blockIdx = 0; blockIdx < chapter.blocks.length; blockIdx++) {
      const block = chapter.blocks[blockIdx]
      if (block === undefined) continue
      const pos = sourceMap?.blockPos.get(block.id) ?? fallback
      const reads: ExprRead[] = []

      for (const run of block.runs) {
        if (run.when !== undefined) collectExprReads(chapter, run.when, reads)
      }
      for (const mod of chapter.mods) {
        if (mod.target !== block.id) continue
        collectExprReads(chapter, mod.when, reads)
        for (const modBlock of mod.blocks ?? []) {
          for (const run of modBlock.runs) {
            if (run.when !== undefined) collectExprReads(chapter, run.when, reads)
          }
        }
      }

      for (const read of reads) {
        if (read.kind === 'seen') {
          const prev = knownBlocks.get(read.id)
          const valid = prev !== undefined && (prev.chapterIdx < chapterIdx || (prev.chapterIdx === chapterIdx && prev.blockIdx < blockIdx))
          if (!valid) {
            addUniqueDiagnostic(seen, diagnostics, {
              severity: 'error',
              code: 'missing-seen-source',
              message: `seen.${read.id} in block ^${block.id} has no preceding block on the reading path`,
              pos,
              blockId: block.id,
            })
          }
        } else {
          const prevChapter = knownFacts.get(read.id)
          const localOrder = localFactSources.get(read.id)
          const hasPrecedingLocal = localOrder !== undefined && localOrder < blockIdx
          if (prevChapter === undefined && !hasPrecedingLocal) {
            addUniqueDiagnostic(seen, diagnostics, {
              severity: 'error',
              code: 'missing-fact-source',
              message: `fact.${read.id} in block ^${block.id} has no preceding source`,
              pos,
              blockId: block.id,
            })
          }
        }
      }

      const fallbackCheck = blockHasFactReads(chapter, block)
      if (fallbackCheck.factReads.length > 0 && !fallbackCheck.hasFallback) {
        addUniqueDiagnostic(seen, diagnostics, {
          severity: 'warning',
          code: 'unset-fact-fallback',
          message: `block ^${block.id} reads fact.* without an unconditional fallback run`,
          pos,
          blockId: block.id,
        })
      }

      if (!knownBlocks.has(block.id)) knownBlocks.set(block.id, { chapterIdx, blockIdx })
    }

    for (const [factId, order] of localFactSources) {
      if (!knownFacts.has(factId)) knownFacts.set(factId, { chapterIdx, blockIdx: order })
    }

    for (const check of entry.portraitChecks ?? []) {
      const touchesSensitive = check.themeIds.some((id) => sensitiveThemes.has(id))
      if (!touchesSensitive) continue
      for (const pattern of reproachPatterns) {
        if (pattern.test(check.text)) {
          addUniqueDiagnostic(seen, diagnostics, {
            severity: 'error',
            code: 'sensitive-reproach',
            message: `portrait block ^${check.blockId} uses reproach phrasing on a sensitive theme`,
            pos: check.pos,
            blockId: check.blockId,
          })
          break
        }
      }
    }
  }
}
