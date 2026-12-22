import type { ChapterTranslations } from '@gbe/core'
import { isBlockId, READER_META_FORMAT, type CompiledChapter } from '@gbe/format'

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function language(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 64 && /^[A-Za-z]{2,8}(?:-[a-zA-Z0-9]{1,8})*$/.test(value)
}

export function decodeTranslations(raw: Record<string, unknown>, defaultLocale: string): {
  locales?: string[]
  translations?: ChapterTranslations
} {
  if (raw['metaFormat'] !== 2 && raw['metaFormat'] !== 3 && raw['metaFormat'] !== READER_META_FORMAT) return {}
  const locales = raw['locales']
  const editions = raw['translations']
  if (locales === undefined && editions === undefined) return {}
  if (!Array.isArray(locales) || locales.length > 64 || !locales.every(language) ||
      !locales.includes(defaultLocale) || new Set(locales).size !== locales.length) {
    throw new Error('invalid locales')
  }
  if (editions === undefined) return { locales }
  if (!Array.isArray(editions) || editions.length >= locales.length) throw new Error('invalid translations')
  const translations = new Map<string, Map<string, string[]>>()
  for (const item of editions) {
    if (!record(item)) throw new Error('invalid translation entry')
    const locale = item['locale']
    const blocks = item['blocks']
    if (!language(locale) || locale === defaultLocale || !locales.includes(locale) ||
        translations.has(locale) || !record(blocks)) throw new Error('invalid translation locale')
    const table = new Map<string, string[]>()
    for (const [id, runs] of Object.entries(blocks)) {
      if (!isBlockId(id) || !Array.isArray(runs) || !runs.length || !runs.every(text => typeof text === 'string')) {
        throw new Error('invalid translation runs')
      }
      table.set(id, runs)
    }
    translations.set(locale, table)
  }
  return { locales, translations }
}

export function validateTranslationRuns(chapter: CompiledChapter, translations?: ChapterTranslations) {
  if (!translations?.size) return
  const blocks = new Map(chapter.blocks.map(block => [block.id, block]))
  for (const mod of chapter.mods) if (mod.blocks) for (const block of mod.blocks) blocks.set(block.id, block)
  for (const table of translations.values()) {
    for (const [id, runs] of table) {
      const block = blocks.get(id)
      if (!block || block.kind === 'lock' || block.kind === 'interrogation' || block.kind === 'portrait' ||
          block.runs.length !== runs.length || block.runs.some((run, i) =>
            Boolean(chapter.strings[run.text]?.trim()) !== Boolean(runs[i]?.trim()))) {
        throw new Error('translation block mismatch')
      }
    }
  }
}
