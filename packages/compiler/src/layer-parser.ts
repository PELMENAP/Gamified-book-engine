import { BLOCK_ID_PATTERN, LAYER_ORDER } from '@gbe/format'
import type { Layer } from '@gbe/format'
import type { BlockIdNode, ContainerNode, ParagraphNode, Position, RawText, SpeakerNode } from './ast.ts'
import { formatPosition } from './errors.ts'
import type { ParseError } from './errors.ts'
import { InlineParser, isBlankText, trimLeadingSpace } from './inline.ts'
import { lex } from './lexer.ts'
import type { PlainToken, Token } from './lexer.ts'

export type LayerOpKind = 'before' | 'after' | 'replace' | 'remove'

export type LayerErrorCode =
  | 'missing-layer'
  | 'duplicate-layer'
  | 'op-before-layer'
  | 'layer-params'
  | 'unknown-layer'
  | 'invalid-priority'
  | 'unknown-directive'
  | 'missing-target'
  | 'malformed-target'
  | 'directive-trailing'
  | 'unexpected-body'
  | 'empty-op'
  | 'missing-end'
  | 'unexpected-end'
  | 'empty-block'
  | 'speaker-name'
  | 'malformed-id'
  | 'id-position'
  | 'syntax-error'

export interface LayerError {
  code: LayerErrorCode
  message: string
  pos: Position
}

export type LayerBlockNode = ParagraphNode | ContainerNode

export interface LayerOpNode {
  kind: LayerOpKind
  pos: Position
  target: BlockIdNode
  children: LayerBlockNode[]
}

export interface LayerFileNode {
  kind: 'layerFile'
  pos: Position
  layer: Layer
  priority: number
  when: RawText
  ops: LayerOpNode[]
}

export interface LayerParseResult {
  layer: LayerFileNode | null
  errors: LayerError[]
}

interface Line {
  tokens: Token[]
  newline: Token | null
}

const LAYER_SET = new Set<string>(LAYER_ORDER)
const OP_NAMES = new Set<string>(['before', 'after', 'replace', 'remove'])
const INT_PATTERN = /^-?[0-9]+$/

export function formatLayerError(error: LayerError): string {
  return `${formatPosition(error.pos)}: [${error.code}] ${error.message}`
}

function splitLines(tokens: readonly Token[]): Line[] {
  const lines: Line[] = []
  let current: Line = { tokens: [], newline: null }
  for (const token of tokens) {
    if (token.kind === 'bom') continue
    if (token.kind === 'newline') {
      current.newline = token
      lines.push(current)
      current = { tokens: [], newline: null }
    } else {
      current.tokens.push(token)
    }
  }
  if (current.tokens.length > 0) lines.push(current)
  return lines
}

function inferLayerFromFile(file: string): Layer | null {
  const base = file.split(/[\\/]/).pop() ?? file
  const parts = base.split('.')
  if (parts.length < 3 || parts[parts.length - 1] !== 'bmd') return null
  const tag = parts[parts.length - 2] ?? ''
  if (tag.startsWith('law-')) return 'law'
  if (tag.startsWith('run-')) return 'run'
  if (tag.startsWith('memory-')) return 'memory'
  if (tag.startsWith('decay-')) return 'decay'
  if (tag.startsWith('time-')) return 'time'
  return tag.length > 0 ? 'card' : null
}

function inferLayerFromWhen(expr: string): Layer {
  const trimmed = expr.trim()
  if (trimmed.includes('law.')) return 'law'
  if (trimmed.includes('run.')) return 'run'
  if (
    trimmed.includes('seen.') ||
    trimmed.includes('marked.') ||
    trimmed.includes('fact.') ||
    trimmed.includes('copied.')
  ) {
    return 'memory'
  }
  if (trimmed.includes('time.')) return 'time'
  return 'card'
}

interface ParsedParam {
  key: string
  value: string
  keyPos: Position
  valuePos: Position
}

function parseLayerParams(raw: RawText, errors: LayerError[]): ParsedParam[] {
  const params: ParsedParam[] = []
  const text = raw.text
  let i = 0

  const posAt = (offset: number): Position => ({
    file: raw.pos.file,
    line: raw.pos.line,
    col: raw.pos.col + offset,
  })

  while (i < text.length) {
    while (i < text.length && (text.charAt(i) === ' ' || text.charAt(i) === '\t')) i++
    if (i >= text.length) break

    const keyStart = i
    while (i < text.length && /[A-Za-z0-9_-]/.test(text.charAt(i))) i++
    const key = text.slice(keyStart, i)
    if (key.length === 0) {
      errors.push({ code: 'layer-params', message: 'expected parameter name in ::layer{...}', pos: posAt(i) })
      break
    }

    while (i < text.length && (text.charAt(i) === ' ' || text.charAt(i) === '\t')) i++
    if (text.charAt(i) !== '=') {
      errors.push({ code: 'layer-params', message: `expected "=" after "${key}" in ::layer{...}`, pos: posAt(i) })
      break
    }
    i++
    while (i < text.length && (text.charAt(i) === ' ' || text.charAt(i) === '\t')) i++

    if (text.charAt(i) === '"') {
      i++
      const valueStart = i
      while (i < text.length && text.charAt(i) !== '"') i++
      if (i >= text.length) {
        errors.push({ code: 'layer-params', message: `unterminated quoted value for "${key}"`, pos: posAt(valueStart - 1) })
        break
      }
      params.push({ key, value: text.slice(valueStart, i), keyPos: posAt(keyStart), valuePos: posAt(valueStart) })
      i++
    } else if (key === 'when') {
      const valueStart = i
      while (i < text.length) {
        const rest = text.slice(i)
        if (/^[ \t]+(?:layer|priority)[ \t]*=/.test(rest)) break
        i++
      }
      const value = text.slice(valueStart, i).trimEnd()
      params.push({ key, value, keyPos: posAt(keyStart), valuePos: posAt(valueStart) })
    } else {
      const valueStart = i
      while (i < text.length && text.charAt(i) !== ' ' && text.charAt(i) !== '\t') i++
      params.push({ key, value: text.slice(valueStart, i), keyPos: posAt(keyStart), valuePos: posAt(valueStart) })
    }
  }

  return params
}

function compareErrors(a: LayerError, b: LayerError): number {
  return a.pos.line - b.pos.line || a.pos.col - b.pos.col
}

export function parseLayerBmd(source: string, file: string): LayerParseResult {
  const errors: LayerError[] = []
  const lines = splitLines(lex(source, file))
  let headerPos: Position | null = null
  let layerKind: Layer | null = null
  let priority = 0
  let whenRaw: RawText | null = null
  const ops: LayerOpNode[] = []
  let currentOp: LayerOpNode | null = null
  const openContainers: ContainerNode[] = []
  let pending: Line[] = []

  const fail = (code: LayerErrorCode, message: string, pos: Position): void => {
    errors.push({ code, message, pos })
  }

  const targetList = (): LayerBlockNode[] | null => {
    const inner = openContainers[openContainers.length - 1]
    if (inner !== undefined) return inner.children
    if (currentOp !== null) return currentOp.children
    return null
  }

  const flushParagraph = (): void => {
    if (pending.length === 0) return
    const group = pending
    pending = []
    const first = group[0]?.tokens[0]
    if (first === undefined) return

    if (currentOp === null) {
      fail('op-before-layer', 'text must appear inside a ::before, ::after or ::replace operation', first.pos)
      return
    }
    if (currentOp.kind === 'remove') {
      fail('unexpected-body', '::remove takes no body paragraphs', first.pos)
      return
    }

    const flat: Token[] = []
    const last = group.length - 1
    let id: BlockIdNode | null = null
    let speaker: SpeakerNode | null = null
    group.forEach((line, index) => {
      const tokens = line.tokens.filter((token) => token.kind !== 'space')
      const tail = tokens[tokens.length - 1]
      for (let i = 0; i < tokens.length; i++) {
        const token = tokens[i]
        if (token === undefined) continue
        if (token.kind === 'id') {
          if (index === last && token === tail) {
            const value = token.text.slice(1)
            if (!BLOCK_ID_PATTERN.test(value)) {
              fail('malformed-id', `malformed block id ${token.text}`, token.pos)
            } else {
              id = { kind: 'id', pos: token.pos, value }
            }
          } else {
            fail('id-position', `block id ${token.text} must end the paragraph`, token.pos)
          }
        } else if (token.kind === 'separator' && tokens[i + 1]?.kind === 'id' && index === last) {
          continue
        } else if (token.kind === 'speaker' && index === 0 && i === 0) {
          const name = token.text.slice(1)
          if (name.length === 0) fail('speaker-name', 'speaker name is missing after "@"', token.pos)
          else speaker = { kind: 'speaker' as const, pos: token.pos, name }
        } else {
          flat.push(token)
        }
      }
      if (index < last && line.newline !== null) {
        flat.push({ kind: 'text', text: '\n', pos: line.newline.pos } satisfies PlainToken)
      }
    })

    const inlineErrors: ParseError[] = []
    const children = new InlineParser(flat, inlineErrors).parse()
    for (const err of inlineErrors) fail('syntax-error', err.message, err.pos)
    if (speaker !== null) trimLeadingSpace(children)
    if (isBlankText(children)) {
      fail('empty-block', 'paragraph has no text', first.pos)
      return
    }
    const paragraph: ParagraphNode = { kind: 'paragraph', pos: first.pos, speaker, children, id }
    targetList()?.push(paragraph)
  }

  const closeCurrentOp = (): void => {
    flushParagraph()
    for (let i = openContainers.length - 1; i >= 0; i--) {
      const container = openContainers[i]
      if (container !== undefined) {
        fail('missing-end', `::${container.kind} is not closed: expected ::end`, container.pos)
      }
    }
    openContainers.length = 0
    if (currentOp !== null && currentOp.kind !== 'remove' && currentOp.children.length === 0) {
      fail('empty-op', `::${currentOp.kind} requires at least one body paragraph`, currentOp.pos)
    }
    currentOp = null
  }

  for (const line of lines) {
    const first = line.tokens[0]
    if (first === undefined || first.kind === 'blank') {
      flushParagraph()
      continue
    }
    if (first.kind !== 'directive') {
      if (first.kind === 'speaker') flushParagraph()
      pending.push(line)
      continue
    }

    const name = first.text.slice(2)
    if (name === 'layer') {
      closeCurrentOp()
      if (headerPos !== null) {
        fail('duplicate-layer', `duplicate ::layer directive, first defined at ${formatPosition(headerPos)}`, first.pos)
        continue
      }
      headerPos = first.pos
      const second = line.tokens[1]
      if (second === undefined || second.kind !== 'params') {
        fail('layer-params', '::layer requires parameters in {...}', first.pos)
        continue
      }
      for (const token of line.tokens.slice(2)) {
        if (token.kind === 'text') fail('directive-trailing', 'unexpected text after ::layer', token.pos)
      }
      const raw: RawText = {
        pos: { file: second.pos.file, line: second.pos.line, col: second.pos.col + 1 },
        text: second.text.slice(1, -1),
      }
      const params = parseLayerParams(raw, errors)
      let explicitLayer: string | null = null
      let explicitPriority: string | null = null
      for (const param of params) {
        if (param.key === 'when') {
          if (param.value.trim().length === 0) {
            fail('layer-params', '::layer parameter "when" cannot be empty', param.valuePos)
          } else {
            whenRaw = { pos: param.valuePos, text: param.value.trim() }
          }
        } else if (param.key === 'layer') {
          explicitLayer = param.value
          if (!LAYER_SET.has(param.value)) {
            fail('unknown-layer', `unknown layer "${param.value}"`, param.valuePos)
          } else {
            layerKind = param.value as Layer
          }
        } else if (param.key === 'priority') {
          explicitPriority = param.value
          if (!INT_PATTERN.test(param.value)) {
            fail('invalid-priority', `invalid priority "${param.value}": expected an integer`, param.valuePos)
          } else {
            priority = Number(param.value)
          }
        } else {
          fail('layer-params', `unknown ::layer parameter "${param.key}"`, param.keyPos)
        }
      }
      if (whenRaw === null && explicitLayer === null && explicitPriority === null && params.length === 0) {
        fail('layer-params', '::layer requires when=<expr>', raw.pos)
      } else if (whenRaw === null) {
        fail('layer-params', '::layer requires when=<expr>', first.pos)
      }
      if (layerKind === null && explicitLayer === null && whenRaw !== null) {
        layerKind = inferLayerFromFile(file) ?? inferLayerFromWhen(whenRaw.text)
      }
      continue
    }

    if (OP_NAMES.has(name)) {
      closeCurrentOp()
      if (headerPos === null) {
        fail('op-before-layer', `::${name} appears before ::layer`, first.pos)
      }
      const tailToken = line.tokens.slice(1).find((t) => t.kind !== 'space' && t.kind !== 'separator')
      if (tailToken === undefined || tailToken.kind !== 'text' || !tailToken.text.startsWith('^')) {
        fail('missing-target', `::${name} requires a target block id ^xxxx`, first.pos)
        continue
      }
      const match = /^(\^\S*)([ \t]+(.+))?$/.exec(tailToken.text)
      const targetText = match?.[1] ?? tailToken.text
      const trailingText = match?.[3]
      if (trailingText !== undefined && trailingText.length > 0) {
        const trailingCol = tailToken.pos.col + tailToken.text.indexOf(trailingText)
        fail('directive-trailing', `unexpected text "${trailingText}" after ::${name} ${targetText}`, {
          file: tailToken.pos.file,
          line: tailToken.pos.line,
          col: trailingCol,
        })
      }
      const value = targetText.slice(1)
      if (!BLOCK_ID_PATTERN.test(value)) {
        fail('malformed-target', `malformed target block id ${targetText}`, tailToken.pos)
        continue
      }
      const op: LayerOpNode = {
        kind: name as LayerOpKind,
        pos: first.pos,
        target: { kind: 'id', pos: tailToken.pos, value },
        children: [],
      }
      ops.push(op)
      currentOp = op
      continue
    }

    if (name === 'core' || name === 'optional') {
      flushParagraph()
      if (currentOp === null) {
        fail('op-before-layer', `::${name} must appear inside a layer operation`, first.pos)
        continue
      }
      if (currentOp.kind === 'remove') {
        fail('unexpected-body', '::remove takes no body blocks', first.pos)
        continue
      }
      const container: ContainerNode = { kind: name, pos: first.pos, params: null, children: [] }
      const dest = targetList()
      if (dest !== null) dest.push(container)
      openContainers.push(container)
      continue
    }

    if (name === 'end') {
      flushParagraph()
      if (openContainers.pop() === undefined) {
        fail('unexpected-end', '::end has no open block to close', first.pos)
      }
      continue
    }

    fail('unknown-directive', `unknown layer directive ::${name}`, first.pos)
  }

  closeCurrentOp()

  if (headerPos === null) {
    fail('missing-layer', 'layer file must begin with ::layer{when=...}', { file, line: 1, col: 1 })
  }

  errors.sort(compareErrors)
  if (errors.length > 0 || headerPos === null || layerKind === null || whenRaw === null) {
    return { layer: null, errors }
  }
  return {
    layer: { kind: 'layerFile', pos: headerPos, layer: layerKind, priority, when: whenRaw, ops },
    errors: [],
  }
}
