import { READER_META_FORMAT, type LocalizedText } from './book.ts'

export interface ReaderLabel {
  index: number
  text: LocalizedText
}

export interface ReaderLabels {
  speakers: ReaderLabel[]
  themes: ReaderLabel[]
}

const SPEAKER_COUNT_LIMIT = 65536
const THEME_COUNT_LIMIT = 32
const LABEL_LENGTH_LIMIT = 256
const LOCALE_LIMIT = 64

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function language(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 64 && /^[a-z]{2,8}(?:-[a-z0-9]{1,8})*$/i.test(value)
}

function entries(raw: unknown, limit: number, locales: readonly string[]): ReaderLabel[] {
  if (!Array.isArray(raw) || raw.length > limit) throw new Error('invalid-label-table')
  const result: ReaderLabel[] = []
  let previous = -1
  for (const item of raw) {
    if (!record(item) || Object.keys(item).length !== 2) throw new Error('invalid-label-entry')
    const { index, text } = item
    if (typeof index !== 'number' || !Number.isSafeInteger(index) || index <= previous || index >= limit ||
        !record(text) || Object.keys(text).length !== locales.length) throw new Error('invalid-label-entry')
    const names: LocalizedText = Object.create(null)
    for (const locale of locales) {
      const name = text[locale]
      if (!Object.hasOwn(text, locale) || typeof name !== 'string' || name.length > LABEL_LENGTH_LIMIT ||
          !name.trim() || /[\u0000-\u001f\u007f-\u009f\u2028\u2029\ud800-\udfff]/u.test(name)) {
        throw new Error('invalid-label-text')
      }
      names[locale] = name
    }
    result.push({ index, text: names })
    previous = index
  }
  return result
}

export function decodeReaderLabels(meta: unknown): ReaderLabels | undefined {
  if (!record(meta)) throw new Error('invalid-label-meta')
  const version = meta['metaFormat']
  if (version === undefined || version === 1 || version === 2 || version === 3) return undefined
  if (version !== READER_META_FORMAT) throw new Error('invalid-label-version')
  const labels = meta['labels']
  if (labels === undefined) return undefined
  const base = meta['defaultLocale']
  const locales = meta['locales'] === undefined ? [base] : meta['locales']
  if (!record(labels) || Object.keys(labels).length !== 2 || !language(base) || !Array.isArray(locales) ||
      locales.length > LOCALE_LIMIT || !locales.every(language) || !locales.includes(base) ||
      new Set(locales).size !== locales.length) throw new Error('invalid-label-meta')
  return {
    speakers: entries(labels['speakers'], SPEAKER_COUNT_LIMIT, locales),
    themes: entries(labels['themes'], THEME_COUNT_LIMIT, locales),
  }
}

export function localizedReaderLabels(labels: ReaderLabels, locale: string, defaultLocale: string) {
  function localize(items: readonly ReaderLabel[]): string[] {
    const result: string[] = []
    for (const { index, text } of items) {
      const key = Object.hasOwn(text, locale) ? locale : defaultLocale
      const value = text[key]
      if (typeof value === 'string') result[index] = value
    }
    return result
  }
  return { speakerLabels: localize(labels.speakers), themeLabels: localize(labels.themes) }
}
