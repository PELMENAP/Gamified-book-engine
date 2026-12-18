import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { BLOCK_ID_PATTERN, SOURCE_FORMAT } from '@gbe/format'
import type { TombstonesFile } from '@gbe/format'
import type { YamlError, YamlValidationResult } from './yaml-errors.ts'
import { failValidation, finishValidation, parseYaml } from './yaml-reader.ts'

const TOMBSTONES_KEYS = new Set(['format', 'ids'])

export interface LoadedTombstones {
  ids: Set<string>
  exists: boolean
  errors: YamlError[]
}

export function validateTombstones(source: string, file = 'tombstones.yaml'): YamlValidationResult<TombstonesFile> {
  const { validator, root } = parseYaml(source, file)
  if (root === null) return failValidation(validator)
  const map = validator.readMap(root, '', TOMBSTONES_KEYS)
  if (map === null) return failValidation(validator)

  const format = validator.readFormat(map, root)
  const idsEntry = validator.getRequired(map, 'ids', '', root)
  const ids =
    idsEntry === null
      ? null
      : validator.readStringArray(idsEntry, 'ids', {
          nonEmpty: true,
          unique: true,
          pattern: BLOCK_ID_PATTERN,
          patternLabel: 'block id',
        })

  if (format === null || ids === null) return failValidation(validator)
  return finishValidation(validator, { format, ids })
}

export function serializeTombstones(ids: Iterable<string>): string {
  const unique = Array.from(new Set(ids)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  for (const id of unique) {
    if (!BLOCK_ID_PATTERN.test(id)) throw new Error(`invalid block id "${id}"`)
  }
  if (unique.length === 0) return `format: ${SOURCE_FORMAT}\nids: []\n`
  const lines = [`format: ${SOURCE_FORMAT}`, 'ids:']
  for (const id of unique) lines.push(`  - "${id}"`)
  return `${lines.join('\n')}\n`
}

export function loadTombstones(bookRoot: string): LoadedTombstones {
  const path = join(bookRoot, 'tombstones.yaml')
  if (!existsSync(path)) return { ids: new Set(), exists: false, errors: [] }
  const result = validateTombstones(readFileSync(path, 'utf8'), 'tombstones.yaml')
  if (result.value === null) return { ids: new Set(), exists: true, errors: result.errors }
  return { ids: new Set(result.value.ids), exists: true, errors: [] }
}

export function saveTombstones(bookRoot: string, ids: Iterable<string>): boolean {
  const path = join(bookRoot, 'tombstones.yaml')
  const next = serializeTombstones(ids)
  if (existsSync(path) && readFileSync(path, 'utf8') === next) return false
  writeFileSync(path, next, 'utf8')
  return true
}
