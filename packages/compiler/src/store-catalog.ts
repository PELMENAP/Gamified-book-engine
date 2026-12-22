import { STORE_BINDINGS, STORE_CLOTHS, STORE_SLUG_PATTERN } from '@gbe/format'
import type { StoreBookSource, StoreSeries, StoreSource } from '@gbe/format'
import type { YamlValidationResult } from './yaml-errors.ts'
import { failValidation, finishValidation, parseYaml, pathIndex, pathProp, type Entry, type YamlValidator } from './yaml-reader.ts'

const STORE_KEYS = new Set(['format', 'name', 'currency', 'opening', 'topUp', 'limit', 'books', 'series'])
const BOOK_KEYS = new Set(['slug', 'source', 'title', 'subtitle', 'annotation', 'price', 'cloth', 'binding'])
const SERIES_KEYS = new Set(['id', 'title', 'note', 'discount', 'books'])
const MAX_DISCOUNT = 90

function fieldReader(validator: YamlValidator, map: Map<string, Entry>, path: string, node: unknown) {
  const entry = (key: string) => validator.getRequired(map, key, path, node)
  const text = (key: string, nonEmpty = true): string => {
    const found = entry(key)
    return found === null ? '' : validator.readString(found, pathProp(path, key), nonEmpty) ?? ''
  }
  const integer = (key: string, min: number, max = Number.MAX_SAFE_INTEGER): number => {
    const found = entry(key)
    const value = found === null ? null : validator.readInt(found, pathProp(path, key), min)
    if (value !== null && value > max) validator.add('invalid-value', pathProp(path, key), `must be at most ${max}`, found?.valueNode)
    return value ?? min
  }
  const choice = <T extends string>(key: string, values: readonly T[]): T => {
    const value = text(key)
    const known = values.find(item => item === value)
    if (value && known === undefined) {
      validator.add('invalid-value', pathProp(path, key), `expected one of ${values.join(', ')}`, map.get(key)?.valueNode)
    }
    return known ?? values[0]!
  }
  const slug = (key: string, seen: Set<string>): string => {
    const value = text(key)
    const node = map.get(key)?.valueNode
    if (value && !STORE_SLUG_PATTERN.test(value)) validator.add('invalid-id', pathProp(path, key), `invalid id "${value}"`, node)
    if (seen.has(value)) validator.add('duplicate-id', pathProp(path, key), `duplicate id "${value}"`, node)
    seen.add(value)
    return value
  }
  return { text, integer, choice, slug }
}

export function validateStore(source: string, file = 'store.yaml'): YamlValidationResult<StoreSource> {
  const { validator, root } = parseYaml(source, file)
  const map = root === null ? null : validator.readMap(root, '', STORE_KEYS)
  if (map === null) return failValidation(validator)
  const format = validator.readFormat(map, root)
  const store = fieldReader(validator, map, '', root)
  const terms = {
    name: store.text('name'), currency: store.text('currency'),
    opening: store.integer('opening', 0), topUp: store.integer('topUp', 1), limit: store.integer('limit', 1),
  }

  const books: StoreBookSource[] = []
  const slugs = new Set<string>()
  const booksEntry = validator.getRequired(map, 'books', '', root)
  const bookItems = booksEntry === null ? null : validator.readSeq(booksEntry, 'books')
  for (const [index, item] of (bookItems ?? []).entries()) {
    const path = pathIndex('books', index)
    const fields = validator.readMap(item, path, BOOK_KEYS, booksEntry?.valueNode)
    if (fields === null) continue
    const book = fieldReader(validator, fields, path, item)
    books.push({
      slug: book.slug('slug', slugs), source: book.text('source'), title: book.text('title'),
      subtitle: book.text('subtitle', false), annotation: book.text('annotation'), price: book.integer('price', 0),
      cloth: book.choice('cloth', STORE_CLOTHS), binding: book.choice('binding', STORE_BINDINGS),
    })
  }
  if (bookItems !== null && books.length === 0) validator.add('invalid-value', 'books', 'expected at least one book', booksEntry?.valueNode)

  const series: StoreSeries[] = []
  const seriesIds = new Set<string>()
  const seriesEntry = validator.getRequired(map, 'series', '', root)
  for (const [index, item] of (seriesEntry === null ? [] : validator.readSeq(seriesEntry, 'series') ?? []).entries()) {
    const path = pathIndex('series', index)
    const fields = validator.readMap(item, path, SERIES_KEYS, seriesEntry?.valueNode)
    if (fields === null) continue
    const entry = fieldReader(validator, fields, path, item)
    const listed = validator.getRequired(fields, 'books', path, item)
    const members = listed === null ? [] : validator.readStringArray(listed, pathProp(path, 'books'), { nonEmpty: true, unique: true }) ?? []
    for (const slug of members) {
      if (!slugs.has(slug)) validator.add('missing-reference', pathProp(path, 'books'), `unknown book "${slug}"`, listed?.valueNode)
    }
    series.push({
      id: entry.slug('id', seriesIds), title: entry.text('title'), note: entry.text('note', false),
      discount: entry.integer('discount', 0, MAX_DISCOUNT), books: members,
    })
  }
  if (format === null || bookItems === null) return failValidation(validator)
  return finishValidation(validator, { format, ...terms, books, series })
}
