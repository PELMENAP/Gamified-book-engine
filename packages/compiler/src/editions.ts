import { lstatSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { validateCardSelection } from '@gbe/core'
import type { BookMeta, EditionSource } from '@gbe/format'
import { loadBook } from './book-loader.ts'
import { renderEpub } from './epub.ts'
import { formatLintDiagnostic } from './lint-types.ts'
import { runChapterPipeline } from './pipeline.ts'
import { isTranslationLocale, translationBlocks } from './translations.ts'
import { renderTypst } from './typst.ts'
import { validateEdition } from './yaml-validate.ts'

type Target = EditionSource['edition']

export interface StaticEdition {
  bookId: string
  contentVersion: number
  title: string
  author: string
  locale: string
  fallbackBlocks?: number
  chapters: { id: string; paragraphs: string[] }[]
}

class EditionLocaleError extends Error {
  constructor() {
    super('Choose a supported language tag declared exactly once in book.yaml')
  }
}

export function selectEditionLocale(book: BookMeta, target: Target, requested: string): string {
  if (!isTranslationLocale(requested) || !book.locales.includes(requested) ||
      book.locales.some(id => id !== requested && id.toLowerCase() === requested.toLowerCase()) ||
      (target === 'print' && !/^[a-z]{2,3}(?:-|$)/i.test(requested))) throw new EditionLocaleError()
  try {
    Intl.getCanonicalLocales(requested)
  } catch {
    throw new EditionLocaleError()
  }
  return requested
}

export function compileEdition(
  bookDir: string, target: Target, strict: boolean, requested?: string, reportTranslation?: (message: string) => void,
): StaticEdition {
  const root = resolve(bookDir)
  const loaded = loadBook(root)
  const { book, deck } = loaded
  if (loaded.errors.length || !book || !deck) throw new Error('Invalid book metadata')
  const locale = requested === undefined ? book.defaultLocale : selectEditionLocale(book, target, requested)
  let fallbackBlocks = 0
  const config = join(root, 'editions', target + '.yaml')
  if (!lstatSync(config).isFile()) throw new Error('Missing edition')
  const { value: edition, errors } = validateEdition(readFileSync(config, 'utf8'))
  if (!edition || errors.length || edition.edition !== target ||
      loaded.editions.filter(item => item.edition === target).length !== 1) throw new Error('Invalid edition')
  for (const law of loaded.laws?.laws ?? []) {
    if (!Object.hasOwn(edition.laws, law.id)) throw new Error('Missing canonical law')
  }
  const chapters: StaticEdition['chapters'] = []
  const declared = new Set<string>()
  for (const partId of book.parts) {
    const part = loaded.parts.find(item => item.id === partId)
    if (!part || !validateCardSelection(deck, edition.cards, partId, true).ok) throw new Error('Invalid part or cards')
    for (const chapterId of part.chapters) {
      if (declared.has(chapterId)) throw new Error('Duplicate chapter')
      declared.add(chapterId)
      const result = runChapterPipeline({
        bookDir: root,
        chapterId,
        target,
        strict,
        snapshot: {
          cards: edition.cards, laws: edition.laws, decay: edition.decay, night: edition.time.night,
          glossaryStage: edition.glossaryStage === 'final' ? Number.MAX_SAFE_INTEGER : edition.glossaryStage,
          locale,
        },
      })
      if (reportTranslation) {
        for (const diagnostic of result.lintReport?.diagnostics ?? []) {
          if (diagnostic.code === 'invalid-translation' || diagnostic.code === 'stale-translation' ||
              diagnostic.code === 'missing-translation') reportTranslation(formatLintDiagnostic(diagnostic))
        }
      }
      if (result.errors.length || !result.output?.trim()) {
        const position = result.errors[0]?.match(/^[a-zA-Z0-9_./-]+\.bmd:\d+:\d+/)?.[0]
        throw new EditionSourceError(chapterId, position)
      }
      if (locale !== book.defaultLocale && result.chapter) {
        const translated = result.translations?.get(locale)
        for (const block of translationBlocks(result.chapter)) {
          if (!translated?.has(block.id)) fallbackBlocks++
        }
      }
      const paragraphs = result.output.trimEnd().split(/\n\n+/)
      chapters.push({ id: chapterId, paragraphs })
    }
  }
  if (!chapters.length) throw new Error('No chapters')
  return {
    bookId: book.id, contentVersion: book.contentVersion, title: book.title[locale] ?? book.title[book.defaultLocale] ?? book.id,
    author: book.author, locale, chapters,
    ...(fallbackBlocks ? { fallbackBlocks } : {}),
  }
}

class EditionSourceError extends Error {
  constructor(chapter: string, position: string | undefined) {
    super('Invalid static chapter ' + chapter + (position ? ' at ' + position : ''))
  }
}

function writeEdition(target: Target, edition: StaticEdition, localized: boolean) {
  const bytes = target === 'epub' ? renderEpub(edition) : renderTypst(edition)
  let dir = process.cwd()
  const segments = localized ? ['editions-out', 'locale-' + edition.locale, target] : ['editions-out', target]
  for (const segment of segments) {
    dir = join(dir, segment)
    if (!lstatSync(dir, { throwIfNoEntry: false })) mkdirSync(dir, { mode: 0o700 })
    if (!lstatSync(dir).isDirectory()) throw new Error('Invalid output directory')
  }
  const name = target === 'epub' ? 'book.epub' : 'book.typ'
  const output = join(dir, name)
  const prior = lstatSync(output, { throwIfNoEntry: false })
  if (prior && (!prior.isFile() || prior.nlink !== 1)) throw new Error('Invalid output file')
  const temp = output + '.' + process.pid + '.tmp'
  writeFileSync(temp, bytes, { flag: 'wx', mode: 0o600 })
  try {
    renameSync(temp, output)
  } catch (error) {
    unlinkSync(temp)
    throw error
  }
  return segments.join('/') + '/' + name
}

export function runEditionCli(command: 'lint' | 'build', argv: readonly string[]): number {
  const flags = new Set<string>()
  let target: Target | undefined
  let locale: string | undefined
  let bookDir = 'book'
  try {
    for (const arg of argv) {
      const flag = arg.split('=', 1)[0] ?? ''
      if (flags.has(flag)) throw new Error('Duplicate option')
      flags.add(flag)
      if (arg === '--target=print') target = 'print'
      else if (arg === '--target=epub') target = 'epub'
      else if (arg.startsWith('--locale=')) locale = arg.slice('--locale='.length)
      else if (arg.startsWith('--book=') && arg.length > '--book='.length) bookDir = arg.slice('--book='.length)
      else if (arg !== '--strict') throw new Error('Unsupported option')
    }
    if (!target) throw new Error('Missing target')
    const edition = compileEdition(
      bookDir, target, flags.has('--strict'), locale,
      command === 'lint' ? message => process.stderr.write(message + '\n') : undefined,
    )
    if (edition.fallbackBlocks) {
      process.stderr.write('Source blocks without a current translation for ' + edition.locale + ': ' + edition.fallbackBlocks + '\n')
    }
    const message = command === 'lint' ? 'Valid static edition' : writeEdition(target, edition, locale !== undefined)
    process.stdout.write(message + ' (' + edition.chapters.length + ' chapters)\n')
    return 0
  } catch (error) {
    if (error instanceof EditionLocaleError) {
      process.stderr.write(error.message + '.\n')
      return 1
    }
    const problem = error instanceof EditionSourceError ? error.message : 'Invalid static edition configuration or output'
    process.stderr.write(problem + '. Check edition YAML, canonical laws and ::print replacements.\n')
    return 1
  }
}
