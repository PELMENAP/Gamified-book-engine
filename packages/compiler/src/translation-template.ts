import { lstatSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { CHAPTER_ID_PATTERN, isBlockId, SOURCE_FORMAT, type CompiledChapter } from '@gbe/format'
import { compileEncryptedBook } from './pipeline.ts'
import { isTranslationLocale, TRANSLATION_MAX_BYTES, translationBlocks, translationSourceHash } from './translations.ts'

const USAGE = 'book translations --locale=<locale> [--book=<dir>] [--chapter=<id>]'

class TemplateError extends Error {}

function options(argv: readonly string[]) {
  const parsed = new Map<string, string>()
  for (const arg of argv) {
    const match = /^--(book|locale|chapter)=(.+)$/.exec(arg)
    if (!match?.[1] || !match[2] || parsed.has(match[1])) throw new TemplateError(USAGE)
    parsed.set(match[1], match[2])
  }
  const locale = parsed.get('locale')
  const chapterId = parsed.get('chapter')
  if (!locale || !isTranslationLocale(locale) || (chapterId && !CHAPTER_ID_PATTERN.test(chapterId))) {
    throw new TemplateError(USAGE)
  }
  const root = resolve(parsed.get('book') ?? 'book')
  const isNotes = (path: string) => path.split(/[\\/]/).some(segment => segment.toLowerCase() === 'notes')
  if (isNotes(root) || isNotes(locale) || isNotes(realpathSync(root))) throw new TemplateError('Invalid template source')
  return { root, locale, chapterId }
}

function localeDirectory(root: string, locale: string) {
  let directory = root
  for (const segment of ['locales', locale]) {
    directory = join(directory, segment)
    if (!lstatSync(directory, { throwIfNoEntry: false })) mkdirSync(directory, { mode: 0o700 })
    if (!lstatSync(directory).isDirectory()) throw new TemplateError('Invalid translation directory')
  }
  return directory
}

function appendSource(lines: string[], chapter: CompiledChapter) {
  for (const block of translationBlocks(chapter)) {
    const runs = block.runs.map(run => chapter.strings[run.text])
    const source = JSON.stringify(runs).replace(/[\u0085\u2028\u2029]/g, char =>
      '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'))
    lines.push(
      '#  "' + block.id + '": {',
      '#    "sourceHash": "' + translationSourceHash(chapter, block) + '",',
      '#    "runs": ' + source,
      '#  },',
    )
  }
}

function template(chapter: CompiledChapter, printChapter: CompiledChapter | undefined) {
  const lines = ['format: ' + SOURCE_FORMAT, 'blocks: {']
  appendSource(lines, chapter)
  if (printChapter?.blocks.length) {
    lines.push('# Print and EPUB replacements')
    appendSource(lines, printChapter)
  }
  lines.push('}', '')
  const text = lines.join('\n')
  if (Buffer.byteLength(text) > TRANSLATION_MAX_BYTES) throw new TemplateError('Translation template exceeds 8 MiB')
  return text
}

export function runTranslationCli(argv: readonly string[]): number {
  try {
    const { root, locale, chapterId } = options(argv)
    const printSources = new Map<string, CompiledChapter>()
    const { book, chapters } = compileEncryptedBook(root, false, printSources)
    if (!book.locales.includes(locale) || locale === book.defaultLocale ||
        book.locales.some(id => id !== locale && id.toLowerCase() === locale.toLowerCase())) {
      throw new TemplateError('Choose a declared non-default locale with a unique language tag')
    }
    const selected = chapters.filter(item => chapterId === undefined || item.chapter.chapterId === chapterId)
    if (!selected.length) throw new TemplateError('Unknown chapter')
    const ids = new Set<string>()
    for (const { chapter, locks } of chapters) {
      for (const lock of locks) {
        for (const block of lock.payload.blocks) {
          if (ids.has(block.id)) throw new TemplateError('Duplicate permanent paragraph ID')
          ids.add(block.id)
        }
      }
      for (const source of [chapter, printSources.get(chapter.chapterId)]) {
        if (!source) continue
        for (const block of translationBlocks(source)) {
          if (!isBlockId(block.id) || ids.has(block.id)) {
            throw new TemplateError('Every translated paragraph needs a unique permanent ID')
          }
          ids.add(block.id)
        }
      }
    }
    const directory = localeDirectory(root, locale)
    let created = 0
    for (const { chapter } of selected) {
      if (!CHAPTER_ID_PATTERN.test(chapter.chapterId)) throw new TemplateError('Invalid chapter ID')
      const path = join(directory, chapter.chapterId + '.yaml')
      const existing = lstatSync(path, { throwIfNoEntry: false })
      if (existing?.isFile()) continue
      if (existing) throw new TemplateError('Invalid translation file')
      writeFileSync(path, template(chapter, printSources.get(chapter.chapterId)), {
        encoding: 'utf8', flag: 'wx', mode: 0o600,
      })
      created++
    }
    process.stdout.write(`translations: created ${created}, kept ${selected.length - created}\n`)
    return 0
  } catch (error) {
    const message = error instanceof TemplateError ? error.message : 'Cannot compile the book or create translation files'
    process.stderr.write('translations: ' + message + '\n')
    return 1
  }
}
