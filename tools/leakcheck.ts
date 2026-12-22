import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, join, relative, resolve } from 'node:path'
import { gunzipSync } from 'node:zlib'
import type { ReaderStorage } from './lib/reader-storage.ts'
import { readText, report, ROOT, walk } from './lib/repo.ts'

const FRAGMENT_MIN = 24
const FRAGMENT_MAX = 64
const FRAGMENTS_PER_FILE = 40
const FIXTURE_FRAGMENT_MIN = 8
const SOURCES: readonly { dir: string; ext: RegExp }[] = [
  { dir: 'book/notes', ext: /\.(md|txt|yaml)$/ },
  { dir: 'book/demo', ext: /\.bmd$/ },
  { dir: 'book/parts', ext: /\.bmd$/ },
  { dir: 'book/portrait', ext: /\.bmd$/ },
]
const IGNORED_SOURCES = new Set(['README.md'])

function plain(text: string): string {
  return text
    .replace(/\^[0-9a-z]{4}\b/g, ' ')
    .replace(/::[a-z]+(\{[^}]*\})?/g, ' ')
    .replace(/\{stat\.[\w.-]+\}/g, '|')
    .replace(/\{[^{}:|]*:/g, '|')
    .replace(/[{}]/g, '|')
    .replace(/@[a-z][\w-]*/g, ' ')
    .replace(/[#*_`>]/g, ' ')
}

export function fragmentsOf(text: string, minimum = FRAGMENT_MIN): string[] {
  const out: string[] = []
  for (const piece of plain(text).split(/[|\n.!?…;]+/)) {
    const trimmed = piece.replace(/\s+/g, ' ').trim()
    if (trimmed.length < minimum) continue
    out.push(trimmed.slice(0, FRAGMENT_MAX))
    if (out.length >= FRAGMENTS_PER_FILE) break
  }
  return out
}

function bookFragments(): string[] {
  const needles: string[] = []
  for (const { dir, ext } of SOURCES) {
    for (const file of walk(dir, (p) => ext.test(p) && !IGNORED_SOURCES.has(basename(p)))) {
      needles.push(basename(file), ...fragmentsOf(readText(file)))
    }
  }
  return needles
}

export function fixtureFragments(dir = 'packages/compiler/test/fixtures/parts'): string[] {
  const files = walk(dir, (p) => p.endsWith('.bmd'))
  const fragments = files.flatMap((file) => fragmentsOf(readText(file), FIXTURE_FRAGMENT_MIN))
  if (fragments.length === 0) throw new Error('No fixture text fragments')
  return fragments
}

function containsFragment(contents: string, needles: readonly string[]): boolean {
  return needles.some((needle) => contents.includes(needle))
}

export function scanStorage(storage: ReaderStorage, needles: readonly string[]): string[] {
  const errors: string[] = []
  if (storage.saves === 0) errors.push('No reader save with a reading position')
  if (storage.indexed.some((value) => containsFragment(value, needles))) errors.push('Plaintext in IndexedDB')
  if (storage.cached.some((value) => containsFragment(value, needles))) errors.push('Plaintext in Cache Storage')
  return errors
}

export function scanDirectory(root: string, needles: readonly string[], fixture: boolean) {
  const errors: string[] = []
  let scanned = 0
  const manifests = new Set<string>()
  const packs = new Set<string>()
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory()) continue
    if (!entry.isFile()) throw new Error('Unsupported output entry')
    const file = join(entry.parentPath, entry.name)
    const name = relative(root, file)
    const bytes = readFileSync(file)
    scanned++
    if (bytes.length > 0) {
      const directory = relative(root, entry.parentPath)
      if (directory === '' || directory === 'packs') {
        if (entry.name === 'manifest.json') manifests.add(directory)
        if (/^[a-z2-7]{26}\.bin$/.test(entry.name)) packs.add(directory)
      }
    }
    if (containsFragment(name, needles) || containsFragment(bytes.toString('utf8'), needles)) {
      errors.push(`Plaintext in output file #${scanned}`)
    } else if (name.endsWith('.gz') && containsFragment(gunzipSync(bytes).toString('utf8'), needles)) {
      errors.push(`Plaintext in gzip output file #${scanned}`)
    }
  }
  if (scanned === 0) errors.push('Empty output directory')
  if (fixture && ![...manifests].some((dir) => packs.has(dir))) errors.push('Missing encrypted fixture manifest or pack')
  return { scanned, errors }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  const options = ['--require', '--fixture', '--reader', '--include-book']
  if (args.some((arg) => arg.startsWith('--') && !options.includes(arg))) {
    return report('leakcheck', ['Unknown option'])
  }
  const fixture = args.includes('--fixture')
  const targets = args.filter((a) => !a.startsWith('--'))
  const dirs = targets.length > 0 ? targets : ['dist']
  const reader = args.includes('--reader')
  const fragments = fixture || reader ? fixtureFragments() : []
  const needles = fixture ? [...fragments] : []
  if (!fixture || args.includes('--include-book')) needles.push(...bookFragments())
  const errors: string[] = []
  let scanned = 0
  for (const dir of dirs) {
    const root = resolve(ROOT, dir)
    if (!existsSync(root)) {
      if (fixture || args.includes('--require')) errors.push('Missing output directory')
      else console.log('leakcheck: missing output directory, nothing to scan')
      continue
    }
    const result = scanDirectory(root, needles, fixture)
    scanned += result.scanned
    errors.push(...result.errors)
  }
  console.log(`leakcheck: ${needles.length} fragment(s), ${scanned} file(s) scanned`)
  if (reader) {
    try {
      const { readFixtureStorage } = await import('./lib/reader-storage.ts')
      const storage = await readFixtureStorage(fragments)
      console.log(`leakcheck: ${storage.saves} save(s), ${storage.responses} cached response(s)`)
      errors.push(...scanStorage(storage, fixture ? needles : needles.concat(fragments)))
    } catch {
      errors.push('Reader storage check failed. Verify the PWA build and Playwright Chromium installation.')
    }
  }
  report('leakcheck', errors)
}

if (import.meta.main) main().catch(() => report('leakcheck', ['Unable to scan inputs or output files']))
