import { createResolvedChapter, resolve } from '@gbe/core'
import type { ResolvedGlossaryTable } from '@gbe/core'
import {
  LAW_UNSET,
  MAX_CARDS,
  OP_CARD,
  OP_COPIED,
  OP_COUNT,
  OP_FACT,
  OP_FACT_EQ,
  OP_MARKED,
  OP_OPERANDS,
  OP_RUN_EQ,
  OP_SEASON_EQ,
  OP_SEEN,
  SEASON_NAMES,
  SEASON_WINTER,
} from '@gbe/format'
import type { CompiledChapter, DeckSource, LawSource, ReaderSnapshot } from '@gbe/format'
import { checkResolvedVariant } from './lint-text.ts'
import { addUniqueDiagnostic, defaultPosition } from './lint-types.ts'
import type { ChapterSourceMap, LintDiagnostic } from './lint-types.ts'

export interface LocalLintOptions {
  chapter: CompiledChapter
  deck: DeckSource
  laws: readonly LawSource[]
  defaultLocale: string
  glossary?: ResolvedGlossaryTable
  sourceMap?: ChapterSourceMap
}

type PredicateKind = 'card' | 'seen' | 'marked' | 'copied' | 'fact' | 'factEq' | 'runN' | 'season'

interface LocalPredicate {
  key: string
  kind: PredicateKind
  id: string
  cardIndex: number
  domain: readonly (string | number | boolean | undefined)[]
}

const MAX_EXHAUSTIVE_PREDICATES = 8
const MAX_EXHAUSTIVE_COMBOS = 256

function collectPredicatesFromExpr(
  chapter: CompiledChapter,
  exprRef: number,
  predicates: Map<string, LocalPredicate>,
  factValues: Map<string, Set<string>>,
): void {
  const expr = chapter.exprs[exprRef]
  if (expr === undefined) return
  let ip = 0
  while (ip < expr.length) {
    const op = expr[ip]
    ip++
    if (op === undefined || op <= 0 || op >= OP_COUNT) break
    const operands = OP_OPERANDS[op] ?? 0
    if (ip + operands > expr.length) break
    if (op === OP_CARD) {
      const idx = expr[ip] ?? -1
      if (idx >= 0 && idx < MAX_CARDS) {
        const key = `card:${idx}`
        if (!predicates.has(key)) predicates.set(key, { key, kind: 'card', id: String(idx), cardIndex: idx, domain: [false, true] })
      }
    } else if (op === OP_SEEN || op === OP_MARKED || op === OP_COPIED) {
      const id = chapter.strings[expr[ip] ?? -1]
      if (id !== undefined) {
        const kind = op === OP_SEEN ? 'seen' : op === OP_MARKED ? 'marked' : 'copied'
        const key = `${kind}:${id}`
        if (!predicates.has(key)) predicates.set(key, { key, kind, id, cardIndex: -1, domain: [false, true] })
      }
    } else if (op === OP_FACT) {
      const id = chapter.strings[expr[ip] ?? -1]
      if (id !== undefined) {
        const key = `fact:${id}`
        if (!predicates.has(key)) predicates.set(key, { key, kind: 'fact', id, cardIndex: -1, domain: [false, true] })
      }
    } else if (op === OP_FACT_EQ) {
      const id = chapter.strings[expr[ip] ?? -1]
      const value = chapter.strings[expr[ip + 1] ?? -1]
      if (id !== undefined && value !== undefined) {
        let values = factValues.get(id)
        if (values === undefined) {
          values = new Set()
          factValues.set(id, values)
        }
        values.add(value)
      }
    } else if (op === OP_RUN_EQ) {
      const key = 'run.n'
      if (!predicates.has(key)) predicates.set(key, { key, kind: 'runN', id: 'run.n', cardIndex: -1, domain: [1, 2] })
    } else if (op === OP_SEASON_EQ) {
      const key = 'time.season'
      if (!predicates.has(key)) {
        const seasons: number[] = []
        for (let s = 0; s < SEASON_NAMES.length; s++) seasons.push(s)
        predicates.set(key, { key, kind: 'season', id: 'time.season', cardIndex: -1, domain: seasons })
      }
    }
    ip += operands
  }
}

function hasLocalPredicate(predicates: ReadonlyMap<string, LocalPredicate>): boolean {
  for (const predicate of predicates.values()) {
    if (predicate.kind !== 'card') return true
  }
  return false
}

function buildExhaustiveRows(predicates: readonly LocalPredicate[]): (string | number | boolean | undefined)[][] {
  let rows: (string | number | boolean | undefined)[][] = [[]]
  for (const predicate of predicates) {
    const next: (string | number | boolean | undefined)[][] = []
    for (const row of rows) {
      for (const value of predicate.domain) next.push([...row, value])
    }
    rows = next
  }
  return rows
}

function buildPairwiseRows(predicates: readonly LocalPredicate[]): (string | number | boolean | undefined)[][] {
  const uncovered = new Set<string>()
  const pairKey = (i: number, vi: number, j: number, vj: number): string => `${i}:${vi}|${j}:${vj}`
  for (let i = 0; i < predicates.length; i++) {
    const pi = predicates[i]
    if (pi === undefined) continue
    for (let j = i + 1; j < predicates.length; j++) {
      const pj = predicates[j]
      if (pj === undefined) continue
      for (let vi = 0; vi < pi.domain.length; vi++) {
        for (let vj = 0; vj < pj.domain.length; vj++) uncovered.add(pairKey(i, vi, j, vj))
      }
    }
  }

  const rows: (string | number | boolean | undefined)[][] = []
  while (uncovered.size > 0) {
    const choiceIndices: number[] = new Array(predicates.length).fill(0)
    for (let i = 0; i < predicates.length; i++) {
      const pi = predicates[i]
      if (pi === undefined) continue
      let bestVi = 0
      let bestScore = -1
      for (let vi = 0; vi < pi.domain.length; vi++) {
        let score = 0
        for (let j = 0; j < i; j++) {
          if (uncovered.has(pairKey(j, choiceIndices[j] ?? 0, i, vi))) score++
        }
        if (score > bestScore) {
          bestScore = score
          bestVi = vi
        }
      }
      choiceIndices[i] = bestVi
    }

    let removed = 0
    for (let i = 0; i < predicates.length; i++) {
      for (let j = i + 1; j < predicates.length; j++) {
        const key = pairKey(i, choiceIndices[i] ?? 0, j, choiceIndices[j] ?? 0)
        if (uncovered.delete(key)) removed++
      }
    }
    if (removed === 0) break
    rows.push(
      predicates.map((predicate, idx) => predicate.domain[choiceIndices[idx] ?? 0]),
    )
  }
  return rows
}

function applyRowToSnapshot(
  predicates: readonly LocalPredicate[],
  row: readonly (string | number | boolean | undefined)[],
  snapshot: ReaderSnapshot,
  seenSet: Set<string>,
  markedSet: Set<string>,
  copiedSet: Set<string>,
  factMap: Map<string, string>,
): string {
  snapshot.cards = 0
  snapshot.time.season = SEASON_WINTER
  snapshot.runN = 1
  seenSet.clear()
  markedSet.clear()
  copiedSet.clear()
  factMap.clear()

  const parts: string[] = []
  for (let i = 0; i < predicates.length; i++) {
    const predicate = predicates[i]
    const value = row[i]
    if (predicate === undefined) continue
    parts.push(`${predicate.key}=${String(value)}`)
    switch (predicate.kind) {
      case 'card':
        if (value === true && predicate.cardIndex >= 0 && predicate.cardIndex < MAX_CARDS) {
          snapshot.cards |= 1 << predicate.cardIndex
        }
        break
      case 'seen':
        if (value === true) seenSet.add(predicate.id)
        break
      case 'marked':
        if (value === true) markedSet.add(predicate.id)
        break
      case 'copied':
        if (value === true) copiedSet.add(predicate.id)
        break
      case 'fact':
        if (value === true) factMap.set(predicate.id, '1')
        break
      case 'factEq':
        if (typeof value === 'string') factMap.set(predicate.id, value)
        break
      case 'runN':
        if (typeof value === 'number') snapshot.runN = value
        break
      case 'season':
        if (typeof value === 'number') snapshot.time.season = value
        break
    }
  }
  return parts.join(' ')
}

export function runLocalLint(
  options: LocalLintOptions,
  seen: Set<string>,
  diagnostics: LintDiagnostic[],
): number {
  const { chapter, laws, glossary, sourceMap } = options
  const out = createResolvedChapter()
  const seenSet = new Set<string>()
  const markedSet = new Set<string>()
  const copiedSet = new Set<string>()
  const factMap = new Map<string, string>()

  let maxBlockIndex = -1
  for (const block of chapter.blocks) {
    if (block.index > maxBlockIndex) maxBlockIndex = block.index
  }
  for (const mod of chapter.mods) {
    for (const block of mod.blocks ?? []) {
      if (block.index > maxBlockIndex) maxBlockIndex = block.index
    }
  }

  const snapshot: ReaderSnapshot = {
    cards: 0,
    laws: new Uint8Array(laws.length).fill(LAW_UNSET),
    time: { night: false, season: SEASON_WINTER },
    runN: 1,
    locale: options.defaultLocale,
    decayStages: new Uint8Array(Math.max(maxBlockIndex + 1, 1)),
    seen: seenSet,
    marked: markedSet,
    facts: factMap,
    copied: copiedSet,
    glossaryStage: 0,
  }

  let groupsChecked = 0
  for (const block of chapter.blocks) {
    const predicates = new Map<string, LocalPredicate>()
    const factValues = new Map<string, Set<string>>()

    for (const run of block.runs) {
      if (run.when !== undefined) collectPredicatesFromExpr(chapter, run.when, predicates, factValues)
    }
    for (const mod of chapter.mods) {
      if (mod.target !== block.id) continue
      collectPredicatesFromExpr(chapter, mod.when, predicates, factValues)
      for (const modBlock of mod.blocks ?? []) {
        for (const run of modBlock.runs) {
          if (run.when !== undefined) collectPredicatesFromExpr(chapter, run.when, predicates, factValues)
        }
      }
    }

    for (const [factId, values] of factValues) {
      const sorted = Array.from(values).sort()
      const domain: (string | undefined)[] = [undefined, ...sorted]
      predicates.set(`factEq:${factId}`, { key: `factEq:${factId}`, kind: 'factEq', id: factId, cardIndex: -1, domain })
    }

    if (!hasLocalPredicate(predicates)) continue
    groupsChecked++

    const list = Array.from(predicates.values()).sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    let product = 1
    for (const predicate of list) product *= predicate.domain.length
    const usePairwise = list.length > MAX_EXHAUSTIVE_PREDICATES || product > MAX_EXHAUSTIVE_COMBOS
    if (usePairwise) {
      addUniqueDiagnostic(seen, diagnostics, {
        severity: 'warning',
        code: 'pairwise-fallback',
        message: `block ^${block.id} has ${list.length} local predicates (${product} combinations); using pairwise coverage`,
        pos: sourceMap?.blockPos.get(block.id) ?? defaultPosition(chapter.chapterId),
        blockId: block.id,
      })
    }

    const rows = usePairwise ? buildPairwiseRows(list) : buildExhaustiveRows(list)
    for (const row of rows) {
      const label = applyRowToSnapshot(list, row, snapshot, seenSet, markedSet, copiedSet, factMap)
      resolve(chapter, snapshot, out, glossary)
      checkResolvedVariant(chapter, sourceMap, out, `local(${block.id}: ${label})`, seen, diagnostics)
    }
  }

  return groupsChecked
}
