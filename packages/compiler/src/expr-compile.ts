import {
  BLOCK_ID_PATTERN,
  CHAPTER_ID_PATTERN,
  EXPR_MAX_LENGTH,
  EXPR_MAX_STACK,
  MAX_CARDS,
  OP_AND,
  OP_CARD,
  OP_COPIED,
  OP_FACT,
  OP_FACT_EQ,
  OP_FALSE,
  OP_LAW_EQ,
  OP_LOCALE_EQ,
  OP_MARKED,
  OP_NOT,
  OP_OR,
  OP_POPS,
  OP_RUN_EQ,
  OP_SEASON_EQ,
  OP_SEEN,
  OP_TIME_NIGHT,
  OP_TRUE,
  SEASON_NAMES,
} from '@gbe/format'
import type { ReaderSnapshot } from '@gbe/format'
import type { Position } from './ast.ts'
import type { ExprAst, ExprError, ExprErrorCode } from './expr.ts'
import { parseExpr, positionAtOffset } from './expr.ts'

export interface LawSymbol {
  index: number
  values: ReadonlyMap<string, number>
}

export interface ExprSymbols {
  cards: ReadonlyMap<string, number>
  laws: ReadonlyMap<string, LawSymbol>
  strings: string[]
  stringIndex?: Map<string, number>
}

export interface ExprCompileResult {
  program: Int16Array | null
  peakStack: number
  errors: ExprError[]
}

const DEFAULT_BASE: Position = { file: '<expr>', line: 1, col: 1 }
const INT16_MAX = 32767
const NON_NEGATIVE_INT = /^[0-9]+$/

export function createExprSymbols(
  cardIds: readonly string[],
  laws: readonly { id: string; values: readonly string[] }[],
  strings: string[] = [],
): ExprSymbols {
  const cardMap = new Map<string, number>()
  for (let i = 0; i < cardIds.length; i++) {
    const id = cardIds[i]
    if (id !== undefined) cardMap.set(id, i)
  }

  const lawMap = new Map<string, LawSymbol>()
  for (let i = 0; i < laws.length; i++) {
    const law = laws[i]
    if (law === undefined) continue
    const valueMap = new Map<string, number>()
    for (let j = 0; j < law.values.length; j++) {
      const value = law.values[j]
      if (value !== undefined) valueMap.set(value, j + 1)
    }
    lawMap.set(law.id, { index: i, values: valueMap })
  }

  const stringIndex = new Map<string, number>()
  for (let i = 0; i < strings.length; i++) {
    const entry = strings[i]
    if (entry !== undefined) stringIndex.set(entry, i)
  }

  return { cards: cardMap, laws: lawMap, strings, stringIndex }
}

function internString(symbols: ExprSymbols, value: string): number {
  if (symbols.stringIndex !== undefined) {
    const existing = symbols.stringIndex.get(value)
    if (existing !== undefined) return existing
    const next = symbols.strings.length
    symbols.strings.push(value)
    symbols.stringIndex.set(value, next)
    return next
  }
  const existing = symbols.strings.indexOf(value)
  if (existing >= 0) return existing
  const next = symbols.strings.length
  symbols.strings.push(value)
  return next
}

function makeError(source: string, base: Position, code: ExprErrorCode, message: string, offset: number): ExprError {
  return { code, message, offset, pos: positionAtOffset(source, offset, base) }
}

export function evaluateExprAst(ast: ExprAst, snapshot: ReaderSnapshot, symbols: ExprSymbols): boolean {
  switch (ast.kind) {
    case 'bool':
      return ast.value
    case 'card': {
      const cardIndex = symbols.cards.get(ast.id)
      if (cardIndex === undefined || cardIndex < 0 || cardIndex >= MAX_CARDS) return false
      return (snapshot.cards & (1 << cardIndex)) !== 0
    }
    case 'lawEq': {
      const law = symbols.laws.get(ast.id)
      if (law === undefined) return false
      const valueIndex = law.values.get(ast.value)
      if (valueIndex === undefined) return false
      return snapshot.laws[law.index] === valueIndex
    }
    case 'timeNight':
      return snapshot.time.night
    case 'seasonEq': {
      const seasonIndex = SEASON_NAMES.indexOf(ast.value)
      return seasonIndex >= 0 && snapshot.time.season === seasonIndex
    }
    case 'runEq':
      return NON_NEGATIVE_INT.test(ast.raw) && snapshot.runN === Number(ast.raw)
    case 'seen':
      return snapshot.seen.has(ast.id)
    case 'marked':
      return snapshot.marked.has(ast.id)
    case 'fact':
      return snapshot.facts.has(ast.id)
    case 'factEq':
      return snapshot.facts.get(ast.id) === ast.value
    case 'copied':
      return snapshot.copied.has(ast.id)
    case 'localeEq':
      return snapshot.locale === ast.value
    case 'not':
      return !evaluateExprAst(ast.operand, snapshot, symbols)
    case 'and':
      return evaluateExprAst(ast.left, snapshot, symbols) && evaluateExprAst(ast.right, snapshot, symbols)
    case 'or':
      return evaluateExprAst(ast.left, snapshot, symbols) || evaluateExprAst(ast.right, snapshot, symbols)
  }
}

export function compileExprAst(
  ast: ExprAst,
  symbols: ExprSymbols,
  source: string,
  base: Position = DEFAULT_BASE,
): ExprCompileResult {
  const cells: number[] = []
  const errors: ExprError[] = []
  let stack = 0
  let peakStack = 0
  let lengthReported = false
  let stackReported = false

  const emitOp = (op: number, offset: number, operands: readonly number[]): void => {
    const pops = OP_POPS[op] ?? 0
    stack = stack - pops + 1
    if (stack > peakStack) peakStack = stack
    if (stack > EXPR_MAX_STACK && !stackReported) {
      stackReported = true
      errors.push(
        makeError(source, base, 'stack-overflow', `expression stack depth exceeds EXPR_MAX_STACK (${EXPR_MAX_STACK})`, offset),
      )
    }
    cells.push(op)
    for (const operand of operands) cells.push(operand)
    if (cells.length > EXPR_MAX_LENGTH && !lengthReported) {
      lengthReported = true
      errors.push(
        makeError(source, base, 'expr-too-long', `expression bytecode exceeds EXPR_MAX_LENGTH (${EXPR_MAX_LENGTH})`, offset),
      )
    }
  }

  const internChecked = (value: string, offset: number): number | null => {
    const index = internString(symbols, value)
    if (index > INT16_MAX) {
      errors.push(makeError(source, base, 'invalid-value', `string table index ${index} exceeds Int16Array range`, offset))
      return null
    }
    return index
  }

  const visit = (node: ExprAst): void => {
    switch (node.kind) {
      case 'bool':
        emitOp(node.value ? OP_TRUE : OP_FALSE, node.offset, [])
        return
      case 'card': {
        const cardIndex = symbols.cards.get(node.id)
        if (cardIndex === undefined) {
          errors.push(makeError(source, base, 'unknown-card', `unknown card "${node.id}"`, node.offset))
          return
        }
        if (cardIndex < 0 || cardIndex >= MAX_CARDS) {
          errors.push(makeError(source, base, 'invalid-value', `card index ${cardIndex} is out of range 0..${MAX_CARDS - 1}`, node.offset))
          return
        }
        emitOp(OP_CARD, node.offset, [cardIndex])
        return
      }
      case 'lawEq': {
        const law = symbols.laws.get(node.id)
        if (law === undefined) {
          errors.push(makeError(source, base, 'unknown-law', `unknown law "${node.id}"`, node.offset))
          return
        }
        const valueIndex = law.values.get(node.value)
        if (valueIndex === undefined) {
          errors.push(
            makeError(source, base, 'unknown-law-value', `unknown value "${node.value}" for law "${node.id}"`, node.valueOffset),
          )
          return
        }
        if (law.index < 0 || law.index > INT16_MAX || valueIndex < 1 || valueIndex > INT16_MAX) {
          errors.push(makeError(source, base, 'invalid-value', `law operands exceed Int16Array range`, node.offset))
          return
        }
        emitOp(OP_LAW_EQ, node.offset, [law.index, valueIndex])
        return
      }
      case 'timeNight':
        emitOp(OP_TIME_NIGHT, node.offset, [])
        return
      case 'seasonEq': {
        const season = SEASON_NAMES.indexOf(node.value)
        if (season < 0) {
          errors.push(makeError(source, base, 'unknown-season', `unknown season "${node.value}"`, node.valueOffset))
          return
        }
        emitOp(OP_SEASON_EQ, node.offset, [season])
        return
      }
      case 'runEq': {
        if (!NON_NEGATIVE_INT.test(node.raw)) {
          errors.push(makeError(source, base, 'invalid-value', `run.n must be a non-negative integer, got "${node.raw}"`, node.valueOffset))
          return
        }
        const value = Number(node.raw)
        if (!Number.isSafeInteger(value) || value > INT16_MAX) {
          errors.push(makeError(source, base, 'invalid-value', `run.n must be in range 0..${INT16_MAX}, got "${node.raw}"`, node.valueOffset))
          return
        }
        emitOp(OP_RUN_EQ, node.offset, [value])
        return
      }
      case 'seen':
      case 'marked': {
        if (!BLOCK_ID_PATTERN.test(node.id)) {
          errors.push(makeError(source, base, 'invalid-id', `invalid block id "${node.id}"`, node.idOffset))
          return
        }
        const idx = internChecked(node.id, node.idOffset)
        if (idx === null) return
        emitOp(node.kind === 'seen' ? OP_SEEN : OP_MARKED, node.offset, [idx])
        return
      }
      case 'copied': {
        if (!CHAPTER_ID_PATTERN.test(node.id)) {
          errors.push(makeError(source, base, 'invalid-id', `invalid chapter id "${node.id}"`, node.idOffset))
          return
        }
        const idx = internChecked(node.id, node.idOffset)
        if (idx === null) return
        emitOp(OP_COPIED, node.offset, [idx])
        return
      }
      case 'fact': {
        const idx = internChecked(node.id, node.idOffset)
        if (idx === null) return
        emitOp(OP_FACT, node.offset, [idx])
        return
      }
      case 'factEq': {
        const factIdx = internChecked(node.id, node.idOffset)
        const valIdx = internChecked(node.value, node.valueOffset)
        if (factIdx === null || valIdx === null) return
        emitOp(OP_FACT_EQ, node.offset, [factIdx, valIdx])
        return
      }
      case 'localeEq': {
        const idx = internChecked(node.value, node.valueOffset)
        if (idx === null) return
        emitOp(OP_LOCALE_EQ, node.offset, [idx])
        return
      }
      case 'not':
        visit(node.operand)
        emitOp(OP_NOT, node.offset, [])
        return
      case 'and':
        visit(node.left)
        visit(node.right)
        emitOp(OP_AND, node.offset, [])
        return
      case 'or':
        visit(node.left)
        visit(node.right)
        emitOp(OP_OR, node.offset, [])
        return
    }
  }

  visit(ast)
  if (errors.length > 0) return { program: null, peakStack, errors }
  return { program: Int16Array.from(cells), peakStack, errors: [] }
}

export function compileExpr(source: string, symbols: ExprSymbols, base: Position = DEFAULT_BASE): ExprCompileResult {
  const parsed = parseExpr(source, base)
  if (parsed.ast === null || parsed.errors.length > 0) {
    return { program: null, peakStack: 0, errors: parsed.errors }
  }
  return compileExprAst(parsed.ast, symbols, source, base)
}
