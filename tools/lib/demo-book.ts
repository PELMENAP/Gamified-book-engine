import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { previewDemo } from '@gbe/compiler'
import { preparePwaFixture, type FixtureScope } from './pwa-fixture.ts'
import { abs } from './repo.ts'

const OMITTED = ['interrogation', 'portrait'] as const
const SHARED = ['deck.yaml', 'laws.yaml', 'themes.yaml', 'tombstones.yaml', 'previews', 'characters']
const SOURCES = ['book.yaml', 'glossary', 'demo', ...SHARED]
const TEST_LOCK_ITERATIONS = '1000'

type Omitted = Record<typeof OMITTED[number], number>

export function omitPassages(source: string, omitted: Omitted): string {
  const kept: string[] = []
  let depth = 0
  for (const line of source.split('\n')) {
    const directive = /^::([a-z]+)/.exec(line)?.[1]
    if (depth === 0) {
      const kind = OMITTED.find(name => name === directive)
      if (kind === undefined) {
        kept.push(line)
        continue
      }
      omitted[kind]++
      depth = 1
    } else if (directive === 'end') {
      depth--
    } else if (directive !== undefined) {
      depth++
    }
  }
  if (depth > 0) throw new Error('Unclosed passage in the demo')
  return kept.join('\n')
}

function latestChange(path: string): number {
  const info = statSync(path)
  if (!info.isDirectory()) return info.mtimeMs
  return readdirSync(path).reduce((latest, name) => Math.max(latest, latestChange(join(path, name))), info.mtimeMs)
}

export function assembleDemoBook(bookDir: string, target: string): Omitted {
  const { loaded, pipeline, chapterId } = previewDemo(bookDir)
  const { book, glossary, errors } = loaded
  if (!book || errors.length || pipeline.errors.length) {
    throw new Error(['Invalid demo', ...errors.map(error => `${error.file}:${error.line}: ${error.message}`), ...pipeline.errors].join('\n'))
  }
  const part = book.parts[0]
  if (part === undefined) throw new Error('Missing first part')
  const write = (path: string, value: unknown) => writeFileSync(join(target, path), JSON.stringify(value))
  const changed = SOURCES.map(name => join(bookDir, name)).filter(path => existsSync(path)).map(latestChange)
  const chapter = join(target, 'parts', part, chapterId)
  mkdirSync(chapter, { recursive: true })
  mkdirSync(join(target, 'glossary'))
  write('book.yaml', {
    ...book, id: `${book.id}-demo`, parts: [part], contentVersion: Math.floor(Math.max(...changed) / 1000),
  })
  write(`parts/${part}/part.yaml`, { id: part, title: book.title, chapters: [chapterId] })
  glossary.forEach((entry, index) => write(`glossary/${index}.yaml`, entry))
  for (const name of SHARED) {
    if (existsSync(join(bookDir, name))) cpSync(join(bookDir, name), join(target, name), { recursive: true })
  }
  const omitted: Omitted = { interrogation: 0, portrait: 0 }
  for (const name of readdirSync(join(bookDir, 'demo')).filter(file => file.endsWith('.bmd'))) {
    writeFileSync(join(chapter, name), omitPassages(readFileSync(join(bookDir, 'demo', name), 'utf8'), omitted))
  }
  return omitted
}

export function prepareDemoFixture(scope: FixtureScope = 'gbe-pwa-test') {
  const target = mkdtempSync(join(tmpdir(), 'gbe-demo-'))
  try {
    const omitted = assembleDemoBook(abs('book'), target)
    for (const kind of OMITTED) {
      if (omitted[kind] > 0) console.log(`Omitted from the demo reader: ${kind} × ${omitted[kind]}`)
    }
    return preparePwaFixture(target, process.env['GBE_LOCK_ITERATIONS'] ?? TEST_LOCK_ITERATIONS, scope)
  } finally {
    rmSync(target, { recursive: true, force: true })
  }
}
