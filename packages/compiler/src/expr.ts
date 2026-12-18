import type { Position } from './ast.ts'
import { formatPosition } from './errors.ts'

export type ExprErrorCode =
  | 'empty-expression'
  | 'unexpected-token'
  | 'unexpected-eof'
  | 'missing-paren'
  | 'missing-comparison'
  | 'unexpected-comparison'
  | 'unknown-field'
  | 'unknown-card'
  | 'unknown-law'
  | 'unknown-law-value'
  | 'unknown-season'
  | 'invalid-id'
  | 'invalid-value'
  | 'expr-too-long'
  | 'stack-overflow'

export interface ExprError {
  code: ExprErrorCode
  message: string
  offset: number
  pos: Position
}

export type ExprAst =
  | { kind: 'bool'; value: boolean; offset: number }
  | { kind: 'card'; id: string; offset: number }
  | { kind: 'lawEq'; id: string; value: string; offset: number; valueOffset: number }
  | { kind: 'timeNight'; offset: number }
  | { kind: 'seasonEq'; value: string; offset: number; valueOffset: number }
  | { kind: 'runEq'; raw: string; offset: number; valueOffset: number }
  | { kind: 'seen'; id: string; offset: number; idOffset: number }
  | { kind: 'marked'; id: string; offset: number; idOffset: number }
  | { kind: 'fact'; id: string; offset: number; idOffset: number }
  | { kind: 'factEq'; id: string; value: string; offset: number; idOffset: number; valueOffset: number }
  | { kind: 'copied'; id: string; offset: number; idOffset: number }
  | { kind: 'localeEq'; value: string; offset: number; valueOffset: number }
  | { kind: 'not'; operand: ExprAst; offset: number }
  | { kind: 'and'; left: ExprAst; right: ExprAst; offset: number }
  | { kind: 'or'; left: ExprAst; right: ExprAst; offset: number }

export interface ExprParseResult {
  ast: ExprAst | null
  errors: ExprError[]
}

interface ExprToken {
  kind: 'lparen' | 'rparen' | 'eq' | 'word'
  text: string
  offset: number
}

const DEFAULT_BASE: Position = { file: '<expr>', line: 1, col: 1 }
const WORD_CHAR = /^[A-Za-z0-9_.-]$/

export function formatExprError(error: ExprError): string {
  return `${formatPosition(error.pos)}: [${error.code}] ${error.message}`
}

export function positionAtOffset(source: string, offset: number, base: Position = DEFAULT_BASE): Position {
  let line = base.line
  let col = base.col
  const limit = Math.min(Math.max(0, offset), source.length)
  for (let i = 0; i < limit; i++) {
    if (source.charAt(i) === '\n') {
      line++
      col = 1
    } else {
      col++
    }
  }
  return { file: base.file, line, col }
}

function makeError(source: string, base: Position, code: ExprErrorCode, message: string, offset: number): ExprError {
  return { code, message, offset, pos: positionAtOffset(source, offset, base) }
}

function isDelimiter(ch: string): boolean {
  return ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n' || ch === '(' || ch === ')' || ch === '='
}

function lexExpr(source: string, base: Position): { tokens: ExprToken[]; errors: ExprError[] } {
  const tokens: ExprToken[] = []
  const errors: ExprError[] = []
  let i = 0

  while (i < source.length) {
    const ch = source.charAt(i)
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      i++
      continue
    }
    if (ch === '(') {
      tokens.push({ kind: 'lparen', text: '(', offset: i })
      i++
      continue
    }
    if (ch === ')') {
      tokens.push({ kind: 'rparen', text: ')', offset: i })
      i++
      continue
    }
    if (ch === '=') {
      if (source.charAt(i + 1) === '=') {
        tokens.push({ kind: 'eq', text: '==', offset: i })
        i += 2
      } else {
        errors.push(makeError(source, base, 'unexpected-token', 'expected "==" instead of "="', i))
        i++
      }
      continue
    }
    if (WORD_CHAR.test(ch)) {
      const start = i
      while (i < source.length && WORD_CHAR.test(source.charAt(i))) i++
      tokens.push({ kind: 'word', text: source.slice(start, i), offset: start })
      continue
    }
    const start = i
    while (i < source.length && !isDelimiter(source.charAt(i)) && !WORD_CHAR.test(source.charAt(i))) i++
    errors.push(makeError(source, base, 'unexpected-token', `unexpected token "${source.slice(start, i)}"`, start))
  }

  return { tokens, errors }
}

class ExprParser {
  readonly source: string
  readonly base: Position
  readonly tokens: readonly ExprToken[]
  readonly errors: ExprError[]
  private cursor = 0

  constructor(source: string, base: Position, tokens: readonly ExprToken[], errors: ExprError[]) {
    this.source = source
    this.base = base
    this.tokens = tokens
    this.errors = errors
  }

  private peek(): ExprToken | undefined {
    return this.tokens[this.cursor]
  }

  private advance(): ExprToken | undefined {
    const token = this.tokens[this.cursor]
    if (token !== undefined) this.cursor++
    return token
  }

  private fail(code: ExprErrorCode, message: string, offset: number): void {
    this.errors.push(makeError(this.source, this.base, code, message, offset))
  }

  parse(): ExprAst | null {
    if (this.tokens.length === 0) {
      if (this.errors.length === 0) {
        this.fail('empty-expression', 'expression is empty', 0)
      }
      return null
    }
    const node = this.parseOr()
    const trailing = this.peek()
    if (trailing !== undefined) {
      if (trailing.kind === 'eq') {
        this.fail('unexpected-comparison', 'operator "==" is not allowed here', trailing.offset)
      } else {
        this.fail('unexpected-token', `unexpected token "${trailing.text}"`, trailing.offset)
      }
    }
    return this.errors.length === 0 ? node : null
  }

  private parseOr(): ExprAst | null {
    let left = this.parseAnd()
    while (left !== null) {
      const token = this.peek()
      if (token === undefined || token.kind !== 'word' || token.text !== 'or') break
      this.advance()
      const right = this.parseAnd()
      if (right === null) return null
      left = { kind: 'or', left, right, offset: token.offset }
    }
    return left
  }

  private parseAnd(): ExprAst | null {
    let left = this.parseNot()
    while (left !== null) {
      const token = this.peek()
      if (token === undefined || token.kind !== 'word' || token.text !== 'and') break
      this.advance()
      const right = this.parseNot()
      if (right === null) return null
      left = { kind: 'and', left, right, offset: token.offset }
    }
    return left
  }

  private parseNot(): ExprAst | null {
    const token = this.peek()
    if (token !== undefined && token.kind === 'word' && token.text === 'not') {
      this.advance()
      const operand = this.parseNot()
      if (operand === null) return null
      return { kind: 'not', operand, offset: token.offset }
    }
    return this.parsePrimary()
  }

  private expectEqValue(fieldLabel: string, offset: number): ExprToken | null {
    const eq = this.peek()
    if (eq === undefined || eq.kind !== 'eq') {
      this.fail('missing-comparison', `expected "==" after "${fieldLabel}"`, eq?.offset ?? this.source.length)
      return null
    }
    this.advance()
    const value = this.advance()
    if (value === undefined) {
      this.fail('unexpected-eof', `expected value after "${fieldLabel} =="`, this.source.length)
      return null
    }
    if (value.kind !== 'word') {
      this.fail('unexpected-token', `expected value after "${fieldLabel} ==", got "${value.text}"`, value.offset)
      return null
    }
    return value
  }

  private forbidComparison(fieldLabel: string): void {
    const next = this.peek()
    if (next !== undefined && next.kind === 'eq') {
      this.fail('unexpected-comparison', `field "${fieldLabel}" does not support "=="`, next.offset)
      this.advance()
      if (this.peek()?.kind === 'word') this.advance()
    }
  }

  private parsePrefixed(prefix: string, text: string, offset: number): { id: string; idOffset: number } | null {
    const id = text.slice(prefix.length)
    if (id.length === 0) {
      this.fail('unknown-field', `incomplete field "${text}"`, offset)
      return null
    }
    return { id, idOffset: offset + prefix.length }
  }

  private parsePrimary(): ExprAst | null {
    const token = this.peek()
    if (token === undefined) {
      this.fail('unexpected-eof', 'unexpected end of expression', this.source.length)
      return null
    }
    if (token.kind === 'lparen') {
      this.advance()
      const inner = this.parseOr()
      const close = this.peek()
      if (close === undefined || close.kind !== 'rparen') {
        this.fail('missing-paren', 'expected closing ")"', close?.offset ?? token.offset)
        return null
      }
      this.advance()
      return inner
    }
    if (token.kind !== 'word') {
      this.fail('unexpected-token', `unexpected token "${token.text}"`, token.offset)
      this.advance()
      return null
    }

    const { text, offset } = token
    this.advance()

    if (text === 'true' || text === 'false') {
      this.forbidComparison(text)
      return { kind: 'bool', value: text === 'true', offset }
    }
    if (text === 'time.night') {
      this.forbidComparison(text)
      return { kind: 'timeNight', offset }
    }
    if (text === 'time.season') {
      const value = this.expectEqValue(text, offset)
      if (value === null) return null
      return { kind: 'seasonEq', value: value.text, offset, valueOffset: value.offset }
    }
    if (text === 'run.n') {
      const value = this.expectEqValue(text, offset)
      if (value === null) return null
      return { kind: 'runEq', raw: value.text, offset, valueOffset: value.offset }
    }
    if (text === 'locale') {
      const value = this.expectEqValue(text, offset)
      if (value === null) return null
      return { kind: 'localeEq', value: value.text, offset, valueOffset: value.offset }
    }
    if (text.startsWith('card.')) {
      const parsed = this.parsePrefixed('card.', text, offset)
      if (parsed === null) return null
      this.forbidComparison(text)
      return { kind: 'card', id: parsed.id, offset }
    }
    if (text.startsWith('law.')) {
      const parsed = this.parsePrefixed('law.', text, offset)
      if (parsed === null) return null
      const value = this.expectEqValue(text, offset)
      if (value === null) return null
      return { kind: 'lawEq', id: parsed.id, value: value.text, offset, valueOffset: value.offset }
    }
    if (text.startsWith('seen.')) {
      const parsed = this.parsePrefixed('seen.', text, offset)
      if (parsed === null) return null
      this.forbidComparison(text)
      return { kind: 'seen', id: parsed.id, offset, idOffset: parsed.idOffset }
    }
    if (text.startsWith('marked.')) {
      const parsed = this.parsePrefixed('marked.', text, offset)
      if (parsed === null) return null
      this.forbidComparison(text)
      return { kind: 'marked', id: parsed.id, offset, idOffset: parsed.idOffset }
    }
    if (text.startsWith('copied.')) {
      const parsed = this.parsePrefixed('copied.', text, offset)
      if (parsed === null) return null
      this.forbidComparison(text)
      return { kind: 'copied', id: parsed.id, offset, idOffset: parsed.idOffset }
    }
    if (text.startsWith('fact.')) {
      const parsed = this.parsePrefixed('fact.', text, offset)
      if (parsed === null) return null
      if (this.peek()?.kind === 'eq') {
        const value = this.expectEqValue(text, offset)
        if (value === null) return null
        return { kind: 'factEq', id: parsed.id, value: value.text, offset, idOffset: parsed.idOffset, valueOffset: value.offset }
      }
      return { kind: 'fact', id: parsed.id, offset, idOffset: parsed.idOffset }
    }
    if (text === 'and' || text === 'or') {
      this.fail('unexpected-token', `unexpected operator "${text}"`, offset)
      return null
    }
    this.fail('unknown-field', `unknown field "${text}"`, offset)
    return null
  }
}

export function parseExpr(source: string, base: Position = DEFAULT_BASE): ExprParseResult {
  const { tokens, errors } = lexExpr(source, base)
  if (errors.length > 0) return { ast: null, errors }
  const parser = new ExprParser(source, base, tokens, errors)
  const ast = parser.parse()
  return { ast, errors: parser.errors }
}

export function printExprAst(ast: ExprAst): string {
  switch (ast.kind) {
    case 'bool':
      return ast.value ? 'true' : 'false'
    case 'card':
      return `card.${ast.id}`
    case 'lawEq':
      return `law.${ast.id} == ${ast.value}`
    case 'timeNight':
      return 'time.night'
    case 'seasonEq':
      return `time.season == ${ast.value}`
    case 'runEq':
      return `run.n == ${ast.raw}`
    case 'seen':
      return `seen.${ast.id}`
    case 'marked':
      return `marked.${ast.id}`
    case 'fact':
      return `fact.${ast.id}`
    case 'factEq':
      return `fact.${ast.id} == ${ast.value}`
    case 'copied':
      return `copied.${ast.id}`
    case 'localeEq':
      return `locale == ${ast.value}`
    case 'not':
      return `(not ${printExprAst(ast.operand)})`
    case 'and':
      return `(${printExprAst(ast.left)} and ${printExprAst(ast.right)})`
    case 'or':
      return `(${printExprAst(ast.left)} or ${printExprAst(ast.right)})`
  }
}
