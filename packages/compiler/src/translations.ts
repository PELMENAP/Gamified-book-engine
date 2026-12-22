import { hash } from 'node:crypto'
import { lstatSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ChapterTranslations } from '@gbe/core'
import { isBlockId, type Block, type BookMeta, type CompiledChapter } from '@gbe/format'
import { defaultPosition, type ChapterSourceMap, type LintDiagnostic } from './lint-types.ts'
import { parseYaml } from './yaml-reader.ts'

const FILE_FIELDS = new Set(['format', 'blocks'])
const BLOCK_FIELDS = new Set(['sourceHash', 'runs'])
export const TRANSLATION_MAX_BYTES = 8 * 1024 * 1024

interface SourceEntry {
  sourceHash: string
  runs: string[]
}

export function translationSourceHash(chapter: CompiledChapter, block: Block): string {
  return hash('sha256', JSON.stringify(block.runs.map(run => chapter.strings[run.text])))
}

export function isTranslationLocale(locale: string): boolean {
  return locale.length <= 64 && /^[A-Za-z]{2,8}(?:-[a-zA-Z0-9]{1,8})*$/.test(locale)
}

export function translationBlocks(chapter: CompiledChapter): Block[] {
  const all = chapter.blocks.slice()
  for (const mod of chapter.mods) if (mod.blocks) for (const block of mod.blocks) all.push(block)
  return all.filter(block => block.runs.length && block.kind !== 'lock' &&
    block.kind !== 'interrogation' && block.kind !== 'portrait')
}

function readTranslationSource(root: string, locale: string, chapter: string): string | null {
  if (!isTranslationLocale(locale) || !/^[a-zA-Z0-9_-]+$/.test(chapter)) {
    throw new Error('Invalid translation path')
  }
  let path = root
  for (const segment of ['locales', locale]) {
    path = join(path, segment)
    const info = lstatSync(path, { throwIfNoEntry: false })
    if (!info) return null
    if (!info.isDirectory()) throw new Error('Invalid translation directory')
  }
  const file = join(path, chapter + '.yaml')
  const info = lstatSync(file, { throwIfNoEntry: false })
  if (!info) return null
  if (!info.isFile() || info.size > TRANSLATION_MAX_BYTES) throw new Error('Invalid translation file')
  return readFileSync(file, 'utf8')
}

function parseTranslations(source: string, file: string, diagnostics: LintDiagnostic[]) {
  const { root, validator } = parseYaml(source, file)
  const output = new Map<string, SourceEntry>()
  const map = root && validator.readMap(root, '', FILE_FIELDS)
  if (map) {
    validator.readFormat(map, root)
    const blocks = validator.getRequired(map, 'blocks', '', root)
    const entries = blocks && validator.readMap(blocks.valueNode, 'blocks', null, blocks.keyNode)
    for (const [id, entry] of entries ?? []) {
      const path = 'blocks.' + id
      if (!isBlockId(id)) {
        validator.add('invalid-id', path, 'expected a permanent block ID', entry.keyNode)
        continue
      }
      const data = validator.readMap(entry.valueNode, path, BLOCK_FIELDS, entry.keyNode)
      if (!data) continue
      const digest = validator.getRequired(data, 'sourceHash', path, entry.valueNode)
      const text = validator.getRequired(data, 'runs', path, entry.valueNode)
      const sourceHash = digest && validator.readString(digest, path + '.sourceHash', true)
      const runs = text && validator.readStringArray(text, path + '.runs', { minLength: 1 })
      if (sourceHash && !/^[0-9a-f]{64}$/.test(sourceHash)) {
        validator.add('invalid-value', path + '.sourceHash', 'expected a lowercase SHA-256 hash', digest?.valueNode)
      }
      if (sourceHash && runs) output.set(id, { sourceHash, runs })
    }
  }
  for (const error of validator.errors) {
    diagnostics.push({
      severity: 'error', code: 'invalid-translation', message: error.path + ' ' + error.message,
      pos: { file, line: error.line, col: error.col },
    })
  }
  return output
}

export function loadChapterTranslations(
  root: string, book: BookMeta, chapter: CompiledChapter, sourceMap?: ChapterSourceMap,
  printChapter?: CompiledChapter,
): { translations: ChapterTranslations; diagnostics: LintDiagnostic[] } {
  const diagnostics: LintDiagnostic[] = []
  const translations = new Map<string, Map<string, string[]>>()
  if (book.locales.length === 1) return { translations, diagnostics }
  if (book.locales.length > 64 || book.locales.some(id => !isTranslationLocale(id))) {
    diagnostics.push({
      severity: 'error', code: 'invalid-translation', pos: defaultPosition('book.yaml'), message: 'Invalid locale list',
    })
    return { translations, diagnostics }
  }
  const sources = new Map<string, { block: Block; owner: CompiledChapter; sourceHash: string }>()
  for (const owner of printChapter ? [chapter, printChapter] : [chapter]) {
    for (const block of translationBlocks(owner)) {
      if (sources.has(block.id)) {
        diagnostics.push({
          severity: 'error', code: 'invalid-translation', blockId: block.id,
          pos: sourceMap?.blockPos.get(block.id) ?? defaultPosition(chapter.chapterId),
          message: 'Duplicate translation source for ^' + block.id,
        })
        continue
      }
      sources.set(block.id, { block, owner, sourceHash: translationSourceHash(owner, block) })
    }
  }
  for (const locale of book.locales) {
    if (locale === book.defaultLocale) continue
    const file = 'locales/' + locale + '/' + chapter.chapterId + '.yaml'
    const valid = new Map<string, string[]>()
    let rows = new Map<string, SourceEntry>()
    try {
      const source = readTranslationSource(root, locale, chapter.chapterId)
      if (source !== null) rows = parseTranslations(source, file, diagnostics)
    } catch {
      diagnostics.push({
        severity: 'error', code: 'invalid-translation', pos: defaultPosition(file), message: 'Cannot read translation file',
      })
      continue
    }
    for (const { block, owner, sourceHash } of sources.values()) {
      const row = rows.get(block.id)
      if (owner === printChapter && !row) continue
      const pos = sourceMap?.blockPos.get(block.id) ?? defaultPosition(chapter.chapterId)
      if (!row || row.sourceHash !== sourceHash) {
        const status = row ? 'stale' : 'missing'
        diagnostics.push({
          severity: 'warning', code: row ? 'stale-translation' : 'missing-translation', pos, blockId: block.id,
          message: `${status} translation for ^${block.id} in ${file}, sourceHash=${sourceHash}, runs=${block.runs.length}`,
        })
      } else if (row.runs.length !== block.runs.length || row.runs.some((text, i) => {
        const run = block.runs[i]
        return !run || Boolean(text.trim()) !== Boolean(owner.strings[run.text]?.trim())
      })) {
        diagnostics.push({
          severity: 'error', code: 'invalid-translation', pos, blockId: block.id,
          message: `translation for ^${block.id} in ${file} must preserve run count and visible text`,
        })
      } else if (owner === chapter) {
        valid.set(block.id, row.runs)
      }
    }
    for (const id of rows.keys()) {
      if (!sources.has(id)) diagnostics.push({
        severity: 'warning', code: 'stale-translation', pos: defaultPosition(file), blockId: id,
        message: 'Translation ignored for absent or protected block ^' + id,
      })
    }
    if (valid.size) translations.set(locale, valid)
  }
  return { translations, diagnostics }
}

export function serializeTranslations(translations?: ChapterTranslations) {
  if (!translations?.size) return undefined
  return Array.from(translations, ([locale, blocks]) => ({ locale, blocks: Object.fromEntries(blocks) }))
}
