import { SOURCE_FORMAT } from '@gbe/format'
import type { LocalizedText } from '@gbe/format'
import { isMap, isScalar, isSeq, LineCounter, parseDocument } from 'yaml'
import type { ParsedNode } from 'yaml'
import type { YamlError, YamlErrorCode, YamlValidationResult } from './yaml-errors.ts'

export interface Entry {
  keyNode: unknown
  valueNode: unknown
}

export function pathProp(base: string, key: string): string {
  return base === '' ? key : `${base}.${key}`
}

export function pathIndex(base: string, index: number): string {
  return `${base}[${index}]`
}

function offsetOf(node: unknown): number | null {
  if (typeof node === 'object' && node !== null && 'range' in node) {
    const range = (node as { range?: readonly [number, ...number[]] | null }).range
    if (range !== undefined && range !== null && typeof range[0] === 'number') return range[0]
  }
  return null
}

function compareErrors(a: YamlError, b: YamlError): number {
  if (a.file !== b.file) return a.file < b.file ? -1 : 1
  if (a.line !== b.line) return a.line - b.line
  if (a.col !== b.col) return a.col - b.col
  if (a.path !== b.path) return a.path < b.path ? -1 : 1
  return 0
}

export class YamlValidator {
  readonly file: string
  readonly lineCounter: LineCounter
  readonly errors: YamlError[] = []

  constructor(file: string, lineCounter: LineCounter) {
    this.file = file
    this.lineCounter = lineCounter
  }

  posAt(offset: number | null | undefined): { line: number; col: number } {
    if (offset === null || offset === undefined || offset < 0) return { line: 1, col: 1 }
    const pos = this.lineCounter.linePos(offset)
    return { line: pos.line, col: pos.col }
  }

  posOf(node: unknown, fallback?: unknown): { line: number; col: number } {
    const primary = offsetOf(node)
    if (primary !== null) return this.posAt(primary)
    return this.posAt(offsetOf(fallback))
  }

  add(code: YamlErrorCode, path: string, message: string, node: unknown, fallback?: unknown): void {
    const { line, col } = this.posOf(node, fallback)
    this.errors.push({ code, file: this.file, line, col, path, message })
  }

  addAtOffset(code: YamlErrorCode, path: string, message: string, offset: number | undefined): void {
    const { line, col } = this.posAt(offset)
    this.errors.push({ code, file: this.file, line, col, path, message })
  }

  readMap(node: unknown, path: string, allowedKeys: ReadonlySet<string> | null, fallback?: unknown): Map<string, Entry> | null {
    if (!isMap(node)) {
      this.add('invalid-type', path, 'expected a mapping', node, fallback)
      return null
    }
    const entries = new Map<string, Entry>()
    for (const pair of node.items) {
      if (!isScalar(pair.key) || typeof pair.key.value !== 'string') {
        this.add('invalid-type', path, 'mapping key must be a string', pair.key, node)
        continue
      }
      const key = pair.key.value
      const childPath = pathProp(path, key)
      if (allowedKeys !== null && !allowedKeys.has(key)) {
        this.add('unknown-field', childPath, `unknown field "${key}"`, pair.key, node)
        continue
      }
      entries.set(key, { keyNode: pair.key, valueNode: pair.value })
    }
    return entries
  }

  getRequired(map: Map<string, Entry>, key: string, parentPath: string, parentNode: unknown): Entry | null {
    const entry = map.get(key)
    if (entry === undefined) {
      this.add('missing-field', pathProp(parentPath, key), `missing required field "${key}"`, parentNode)
      return null
    }
    return entry
  }

  readSeq(entry: Entry, path: string): ParsedNode[] | null {
    if (!isSeq(entry.valueNode)) {
      this.add('invalid-type', path, 'expected a sequence', entry.valueNode, entry.keyNode)
      return null
    }
    return entry.valueNode.items as ParsedNode[]
  }

  readString(entry: Entry, path: string, nonEmpty: boolean): string | null {
    if (!isScalar(entry.valueNode) || typeof entry.valueNode.value !== 'string') {
      this.add('invalid-type', path, 'expected a string', entry.valueNode, entry.keyNode)
      return null
    }
    const value = entry.valueNode.value
    if (nonEmpty && value.length === 0) {
      this.add('invalid-value', path, 'must be a non-empty string', entry.valueNode, entry.keyNode)
      return null
    }
    return value
  }

  readNullableString(entry: Entry, path: string): { ok: true; value: string | null } | { ok: false } {
    if (entry.valueNode === null || (isScalar(entry.valueNode) && entry.valueNode.value === null)) {
      return { ok: true, value: null }
    }
    if (!isScalar(entry.valueNode) || typeof entry.valueNode.value !== 'string') {
      this.add('invalid-type', path, 'expected a string or null', entry.valueNode, entry.keyNode)
      return { ok: false }
    }
    const value = entry.valueNode.value
    if (value.length === 0) {
      this.add('invalid-value', path, 'must be a non-empty string or null', entry.valueNode, entry.keyNode)
      return { ok: false }
    }
    return { ok: true, value }
  }

  readBoolean(entry: Entry, path: string): boolean | null {
    if (!isScalar(entry.valueNode) || typeof entry.valueNode.value !== 'boolean') {
      this.add('invalid-type', path, 'expected a boolean', entry.valueNode, entry.keyNode)
      return null
    }
    return entry.valueNode.value
  }

  readInt(entry: Entry, path: string, min: number): number | null {
    if (!isScalar(entry.valueNode) || typeof entry.valueNode.value !== 'number' || !Number.isInteger(entry.valueNode.value)) {
      this.add('invalid-type', path, 'expected an integer', entry.valueNode, entry.keyNode)
      return null
    }
    const value = entry.valueNode.value
    if (value < min) {
      this.add('invalid-value', path, `expected an integer >= ${min}`, entry.valueNode, entry.keyNode)
      return null
    }
    return value
  }

  readNullableNumber(entry: Entry, path: string): { ok: true; value: number | null } | { ok: false } {
    if (entry.valueNode === null || (isScalar(entry.valueNode) && entry.valueNode.value === null)) {
      return { ok: true, value: null }
    }
    if (!isScalar(entry.valueNode) || typeof entry.valueNode.value !== 'number' || !Number.isFinite(entry.valueNode.value)) {
      this.add('invalid-type', path, 'expected a finite number or null', entry.valueNode, entry.keyNode)
      return { ok: false }
    }
    return { ok: true, value: entry.valueNode.value }
  }

  readFormat(map: Map<string, Entry>, parentNode: unknown): number | null {
    const entry = this.getRequired(map, 'format', '', parentNode)
    if (entry === null) return null
    if (!isScalar(entry.valueNode) || typeof entry.valueNode.value !== 'number' || !Number.isInteger(entry.valueNode.value)) {
      this.add('invalid-type', 'format', 'expected an integer', entry.valueNode, entry.keyNode)
      return null
    }
    const value = entry.valueNode.value
    if (value !== SOURCE_FORMAT) {
      this.add('invalid-format', 'format', `expected format ${SOURCE_FORMAT}, got ${value}`, entry.valueNode, entry.keyNode)
      return null
    }
    return value
  }

  readStringArray(
    entry: Entry,
    path: string,
    opts: { nonEmpty?: boolean; unique?: boolean; pattern?: RegExp; patternLabel?: string; minLength?: number },
  ): string[] | null {
    const items = this.readSeq(entry, path)
    if (items === null) return null
    const values: string[] = []
    const seen = new Set<string>()
    for (let i = 0; i < items.length; i++) {
      const item = items[i]
      const itemPath = pathIndex(path, i)
      if (!isScalar(item) || typeof item.value !== 'string') {
        this.add('invalid-type', itemPath, 'expected a string', item, entry.valueNode)
        continue
      }
      const value = item.value
      if ((opts.nonEmpty ?? false) && value.length === 0) {
        this.add('invalid-value', itemPath, 'must be a non-empty string', item, entry.valueNode)
        continue
      }
      if (opts.pattern !== undefined && !opts.pattern.test(value)) {
        this.add('invalid-id', itemPath, `invalid ${opts.patternLabel ?? 'id'} "${value}"`, item, entry.valueNode)
        continue
      }
      if ((opts.unique ?? false) && seen.has(value)) {
        this.add('duplicate-id', itemPath, `duplicate value "${value}"`, item, entry.valueNode)
        continue
      }
      seen.add(value)
      values.push(value)
    }
    if (opts.minLength !== undefined && items.length < opts.minLength) {
      this.add('invalid-value', path, `expected at least ${opts.minLength} items`, entry.valueNode, entry.keyNode)
    }
    return values
  }

  readLocalizedText(entry: Entry, path: string, locales: readonly string[] | undefined): LocalizedText | null {
    const map = this.readMap(entry.valueNode, path, null, entry.keyNode)
    if (map === null) return null
    const result: LocalizedText = {}
    for (const [locale, localeEntry] of map) {
      const locPath = pathProp(path, locale)
      if (locale.length === 0) {
        this.add('invalid-value', locPath, 'locale key must be non-empty', localeEntry.keyNode, entry.valueNode)
        continue
      }
      const text = this.readString(localeEntry, locPath, true)
      if (text !== null) result[locale] = text
    }
    if (locales !== undefined && locales.length > 0) {
      for (const locale of locales) {
        if (!map.has(locale)) {
          this.add('missing-locale', pathProp(path, locale), `missing text for locale "${locale}"`, entry.valueNode, entry.keyNode)
        }
      }
    } else if (map.size === 0) {
      this.add('missing-locale', path, 'expected at least one locale entry', entry.valueNode, entry.keyNode)
    }
    return result
  }

  readStringMap(entry: Entry, path: string): Record<string, string> | null {
    const map = this.readMap(entry.valueNode, path, null, entry.keyNode)
    if (map === null) return null
    const result: Record<string, string> = {}
    for (const [key, itemEntry] of map) {
      const itemPath = pathProp(path, key)
      if (key.length === 0) {
        this.add('invalid-value', itemPath, 'key must be non-empty', itemEntry.keyNode, entry.valueNode)
        continue
      }
      const value = this.readString(itemEntry, itemPath, true)
      if (value !== null) result[key] = value
    }
    return result
  }
}

export function parseYaml(source: string, file: string): { validator: YamlValidator; root: ParsedNode | null } {
  const lineCounter = new LineCounter()
  const doc = parseDocument(source, { lineCounter, strict: true, uniqueKeys: true, prettyErrors: false })
  const validator = new YamlValidator(file, lineCounter)
  for (const err of doc.errors) {
    validator.addAtOffset('yaml-syntax', '', err.message, err.pos[0])
  }
  if (doc.errors.length > 0) return { validator, root: null }
  if (doc.contents === null) {
    validator.addAtOffset('invalid-type', '', 'empty YAML document', 0)
    return { validator, root: null }
  }
  return { validator, root: doc.contents }
}

export function failValidation<T>(validator: YamlValidator): YamlValidationResult<T> {
  validator.errors.sort(compareErrors)
  return { value: null, errors: validator.errors }
}

export function finishValidation<T>(validator: YamlValidator, value: T): YamlValidationResult<T> {
  validator.errors.sort(compareErrors)
  return { value: validator.errors.length === 0 ? value : null, errors: validator.errors }
}
