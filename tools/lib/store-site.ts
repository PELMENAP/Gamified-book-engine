import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createTestAccess, formatYamlError, loadBook, validateStore } from '@gbe/compiler'
import { prepareDemoFixture } from './demo-book.ts'
import { preparePwaFixture } from './pwa-fixture.ts'
import { abs } from './repo.ts'
import type { SiteFiles } from './site.ts'

const SCOPE = 'gbe-store-test'
const DEMO = 'demo'
const TEST_LOCK_ITERATIONS = '1000'
const LOCALE = 'ru'

const ACCESS_FILE = 'test-access.txt'

export const CATALOG_FILE = 'store/catalog.json'

export function readStoreSource(file = join(abs('book'), 'store.yaml')) {
  const { value, errors } = validateStore(readFileSync(file, 'utf8'))
  if (value === null || errors.length) throw new Error(['Invalid store', ...errors.map(formatYamlError)].join('\n'))
  return value
}

function describeBook(source: string) {
  const { book, deck, parts, errors } = loadBook(source === DEMO ? abs('book') : abs(source))
  if (!book || errors.length) throw new Error(`Invalid store book: ${source}`)
  return {
    title: book.title[LOCALE] ?? '', author: book.author,
    parts: source === DEMO ? 1 : book.parts.length,
    chapters: source === DEMO ? 1 : parts.reduce((sum, part) => sum + part.chapters.length, 0),
    cards: deck?.cards.length ?? 0,
  }
}

export async function prepareStoreFiles(files: SiteFiles): Promise<void> {
  const store = readStoreSource()
  const books = []
  for (const { source, ...entry } of store.books) {
    const { title, ...details } = describeBook(source)
    if (title !== entry.title) throw new Error(`The store title differs from the book title: ${entry.slug}`)
    const fixture = source === DEMO ? prepareDemoFixture(SCOPE) : preparePwaFixture(abs(source), TEST_LOCK_ITERATIONS, SCOPE)
    const { bookId, publicKey } = fixture.trust
    const access = await createTestAccess(fixture.root, bookId, fixture.contentVersion)
    for (const [name, bytes] of fixture.files) {
      if (name.startsWith('packs/')) files.set(`b/${entry.slug}/${name}`, bytes)
    }
    files.set(`b/${entry.slug}/v/${access.file}`, Buffer.from(access.bytes))
    files.set(`b/${entry.slug}/${ACCESS_FILE}`, Buffer.from(access.code))
    books.push({ ...entry, ...details, bookId, publicKey })
  }
  files.set(CATALOG_FILE, Buffer.from(JSON.stringify({ ...store, books })))
}
