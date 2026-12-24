import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadBook } from '../src/book-loader.ts'
import { compileEdition, selectEditionLocale } from '../src/editions.ts'
import { renderEpub } from '../src/epub.ts'
import { bookTestDirectory, runChapterPipeline } from '../src/index.ts'
import { compileEncryptedBook } from '../src/pipeline.ts'
import { runTranslationCli } from '../src/translation-template.ts'
import { renderTypst } from '../src/typst.ts'

const BOOK = join(import.meta.dirname, 'book-mechanics')
const FIRST = 'parts/01/ch01/s01.bmd'
const roots: string[] = []

function temporary(): string {
  const root = mkdtempSync(join(tmpdir(), 'gbe-mechanics-'))
  roots.push(root)
  return root
}

function changed(path: string, from: string, to: string): string {
  const root = temporary()
  cpSync(BOOK, root, { recursive: true })
  const file = join(root, path)
  const source = readFileSync(file, 'utf8')
  const newline = source.includes('\r\n') ? '\r\n' : '\n'
  const original = from.replaceAll('\n', newline)
  expect(source).toContain(original)
  writeFileSync(file, source.replace(original, () => to.replaceAll('\n', newline)))
  return root
}

afterEach(() => {
  vi.restoreAllMocks()
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('text preview of interactive blocks', () => {
  const preview = (bookDir: string) => runChapterPipeline({ bookDir, chapterId: 'ch01', target: 'text' })

  it.each(['ch01', 'ch02', 'ch03'])('lints %s of the mechanics book with no finding except missing translations', chapterId => {
    const result = runChapterPipeline({ bookDir: BOOK, chapterId, target: 'text' })
    expect(result.errors).toEqual([])
    expect(result.lintReport?.diagnostics.filter(item => item.code !== 'missing-translation')).toEqual([])
  })

  it('shows the question with ordinary answers and hides effects, reactions and the witness answer', () => {
    const { output } = preview(BOOK)
    expect(output).toContain('Почему открылась дверь?\n— Подул ветер.\n— Кто-то потянул за ручку.')
    for (const hidden of ['law.', 'fact.', 'Смотритель', 'Я промолчу', 'Дверь открылась сама']) expect(output).not.toContain(hidden)
  })

  it.each([
    ['a malformed answer', 'A wind Подул ветер. => law.axis=alpha', 'A wind Подул ветер.'],
    ['a reaction without an answer', 'R hand', 'R other'],
    ['a missing question', 'Q Почему', 'Почему'],
    ['missing parameters', '{id=arrival with=guide}', '{id=arrival}'],
  ])('reports %s with a position', (_name, from, to) => {
    const { errors, output } = preview(changed(FIRST, from, to))
    expect(output).toBeNull()
    expect(errors).toHaveLength(1)
    expect(errors[0]).toMatch(/s01\.bmd:\d+:\d+/)
  })
})

describe('encrypted build metadata', () => {
  it('separates questions, locks and the portrait from the chapter text', () => {
    const { chapters, portrait, translations } = compileEncryptedBook(BOOK, false)
    expect(chapters.map(item => item.chapter.chapterId)).toEqual(['ch01', 'ch02', 'ch03'])
    const [first] = chapters
    expect(first?.interrogations).toHaveLength(1)
    expect(first?.interrogations[0]).toMatchObject({ id: 'arrival', with: 'guide', blockId: 'm010' })
    expect(first?.interrogations[0]?.answers.map(item => [item.id, item.witness, item.law?.value]))
      .toEqual([['wind', false, 'alpha'], ['hand', false, 'beta'], ['quiet', true, 'alpha']])
    expect(first?.locks.map(item => item.lockId)).toEqual(['tree'])
    const strings = JSON.stringify(first?.chapter.strings)
    for (const secret of ['вторая связка', 'сирен', 'Почему открылась']) expect(strings).not.toContain(secret)
    expect(portrait?.neutral).toBe('На этом записи заканчиваются.')
    expect(portrait?.claims.map(item => [item.stat, item.operator, item.threshold])).toEqual([['revisits', '>=', 3]])
    expect(translations.get('ch02')?.get('en')?.size).toBe(6)
  })

  it.each([
    ['an answer that uses an unknown law value', FIRST, '=> law.axis=beta', '=> law.axis=gamma', 'Invalid interrogation metadata in ch01'],
    ['a law without a visible effect', 'parts/01/ch02/s01.bmd', '{if law.axis == alpha: Её толкнул ветер.}{if law.axis == beta: Её открыла чья-то рука.}', '', 'Missing visible effect of law.axis in ch02'],
    ['a portrait of an unknown theme', 'portrait/letters.bmd', 'stat.letters.revisits >= 3', 'stat.other.revisits >= 3', 'Unknown portrait theme'],
    ['a portrait without a neutral version', 'portrait/letters.bmd', 'id=quiet neutral=true', 'id=quiet neutral=false', 'Invalid neutral portrait'],
    ['a portrait without a rejection', 'portrait/letters.bmd', ' reject="Возможно, я неверно понял эти возвращения."', '', 'missing rejection response'],
    ['a reproach about a sensitive theme', 'portrait/letters.bmd', 'stat.letters.revisits >= 3"', 'stat.home.revisits >= 3" reproach=true', 'sensitive-reproach'],
  ])('rejects %s', (_name, path, from, to, message) => {
    expect(() => compileEncryptedBook(changed(path, from, to), false)).toThrow(message)
  })
})

describe('static editions', () => {
  it('requires every translation only in strict mode', () => {
    expect(() => compileEdition(BOOK, 'epub', true)).toThrow('Invalid static chapter ch01')
    expect(compileEdition(BOOK, 'epub', false, 'en').fallbackBlocks).toBeGreaterThan(0)
  })

  it.each(['print', 'epub'] as const)('replaces every interactive block in the %s edition', target => {
    const edition = compileEdition(BOOK, target, false)
    const text = edition.chapters.flatMap(item => item.paragraphs).join('\n')
    expect(edition.chapters).toHaveLength(3)
    expect(text).toContain('Дверь открылась сама собой.')
    expect(text).toContain('Вторая связка писем лежала под подоконником.')
    for (const hidden of ['Почему открылась дверь?', 'сирень', 'law.', '{', '^m0']) expect(text).not.toContain(hidden)
  })

  it('stops when an interactive block has no replacement', () => {
    const root = changed(FIRST, '::print\nВторая связка писем лежала под подоконником. ^p011\n::end\n', '')
    expect(() => compileEdition(root, 'print', false)).toThrow('Invalid static chapter ch01')
  })

  it('escapes book text in both output languages', () => {
    const edition = {
      bookId: 'book', contentVersion: 1, title: 'A & B', author: '', locale: 'en',
      chapters: [{ id: 'ch01', paragraphs: ['<script>#eval("x")</script> \\ "quoted"'] }],
    }
    const typst = renderTypst(edition)
    expect(typst).toContain('#text("<script>#eval(\\"x\\")</script> \\\\ \\"quoted\\"")')
    const epub = Buffer.from(renderEpub(edition))
    expect(epub.subarray(30, 58).toString('latin1')).toBe('mimetypeapplication/epub+zip')
    expect(Buffer.from(renderEpub(edition))).toEqual(epub)
    expect(() => renderEpub({ ...edition, chapters: [] })).toThrow()
    expect(() => renderTypst({ ...edition, title: ' ' })).toThrow()
    expect(() => renderEpub({ ...edition, title: 'a\u0000' })).toThrow()
  })

  it('accepts only a declared locale', () => {
    const { book } = loadBook(BOOK)
    expect(selectEditionLocale(book!, 'epub', 'en')).toBe('en')
    for (const locale of ['de', 'EN', '../en', '']) expect(() => selectEditionLocale(book!, 'epub', locale)).toThrow()
  })
})

describe('translations', () => {
  it('marks a translation stale after the source changes and shows the source instead', () => {
    const root = changed('parts/01/ch02/s01.bmd', 'Кто-то вынес из ящика листы.', 'Кто-то вынес из ящика письма.')
    const { lintReport, output } = runChapterPipeline({ bookDir: root, chapterId: 'ch02', target: 'text', snapshot: { locale: 'en' } })
    expect(lintReport?.diagnostics.map(item => item.code)).toEqual(['stale-translation'])
    expect(output).toContain('Кто-то вынес из ящика письма.')
    expect(output).toContain('On the second day the door was open again.')
  })

  it('creates missing template files and keeps the existing translation', () => {
    const root = temporary()
    cpSync(BOOK, root, { recursive: true })
    vi.spyOn(process.stdout, 'write').mockReturnValue(true)
    vi.spyOn(process.stderr, 'write').mockReturnValue(true)
    const existing = readFileSync(join(root, 'locales/en/ch02.yaml'), 'utf8')
    expect(runTranslationCli(['--book=' + root, '--locale=en'])).toBe(0)
    expect(readFileSync(join(root, 'locales/en/ch02.yaml'), 'utf8')).toBe(existing)
    const created = readFileSync(join(root, 'locales/en/ch01.yaml'), 'utf8')
    for (const id of ['m001', 'p010', 'p011']) expect(created).toContain('"' + id + '"')
    expect(runTranslationCli(['--book=' + root, '--locale=ru'])).toBe(1)
    expect(runTranslationCli(['--book=' + root, '--locale=../x'])).toBe(1)
  })
})

describe('local test directories', () => {
  it('separates books and keeps the first layout for the book that owns it', () => {
    const root = temporary()
    const first = bookTestDirectory(root, 'sample', 'first')
    const second = bookTestDirectory(root, 'sample', 'second')
    expect(first).not.toBe(second)
    expect(bookTestDirectory(root, 'sample', 'first')).toBe(first)
    const base = join(first, '..', '..')
    mkdirSync(join(base, 'dist', 'web'), { recursive: true })
    writeFileSync(join(base, 'dist', 'web', 'manifest.json'), JSON.stringify({ manifest: JSON.stringify({ bookId: 'first' }) }))
    expect(bookTestDirectory(root, 'sample', 'first')).toBe(base)
    expect(bookTestDirectory(root, 'sample', 'second')).toBe(second)
  })
})
