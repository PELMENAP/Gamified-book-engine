import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assignBlockIds, checkReleaseBlockIds, formatBlockIdError } from './block-ids.ts'
import type { SourceFile } from './parser.ts'
import { loadTombstones, saveTombstones } from './tombstones.ts'
import { formatYamlError } from './yaml-errors.ts'

function collectBmdFiles(rootDir: string, currentRel = ''): string[] {
  const dir = currentRel === '' ? rootDir : join(rootDir, currentRel)
  if (!existsSync(dir)) return []
  const files: string[] = []
  const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  for (const entry of entries) {
    const rel = currentRel === '' ? entry.name : `${currentRel}/${entry.name}`
    if (entry.isDirectory()) {
      if (entry.name === 'notes') continue
      files.push(...collectBmdFiles(rootDir, rel))
    } else if (entry.isFile() && entry.name.endsWith('.bmd') && entry.name.split('.').length === 2) {
      files.push(rel)
    }
  }
  return files
}

function readSourceFiles(rootDir: string, relPaths: readonly string[]): SourceFile[] {
  return relPaths.map((file) => ({ file, source: readFileSync(join(rootDir, file), 'utf8') }))
}

function parseArgs(argv: readonly string[]): { bookDir: string; check: boolean; error: string | null } {
  let bookDir = 'book'
  let check = false
  let hasDir = false
  for (const arg of argv) {
    if (arg === '--check') {
      check = true
    } else if (arg.startsWith('-')) {
      return { bookDir, check, error: `unknown option "${arg}"` }
    } else if (hasDir) {
      return { bookDir, check, error: `unexpected argument "${arg}"` }
    } else {
      bookDir = arg
      hasDir = true
    }
  }
  return { bookDir, check, error: null }
}

export function runBookIdsCli(argv: readonly string[]): number {
  const parsed = parseArgs(argv)
  if (parsed.error !== null) {
    process.stderr.write(`book ids: ${parsed.error}\n`)
    return 1
  }
  const rootDir = resolve(parsed.bookDir)
  if (!existsSync(rootDir)) {
    process.stderr.write(`book ids: directory not found: ${parsed.bookDir}\n`)
    return 1
  }

  const loaded = loadTombstones(rootDir)
  if (loaded.errors.length > 0) {
    for (const error of loaded.errors) process.stderr.write(`${formatYamlError(error)}\n`)
    return 1
  }

  const relPaths = collectBmdFiles(rootDir)
  const sources = readSourceFiles(rootDir, relPaths)

  if (parsed.check) {
    const result = checkReleaseBlockIds(sources, loaded.ids)
    if (result.errors.length > 0) {
      for (const error of result.errors) process.stderr.write(`${formatBlockIdError(error)}\n`)
      return 1
    }
    return 0
  }

  const result = assignBlockIds(sources, { tombstones: loaded.ids })
  if (result.errors.length > 0) {
    for (const error of result.errors) process.stderr.write(`${formatBlockIdError(error)}\n`)
    return 1
  }

  for (const entry of result.files) {
    if (entry.changed) writeFileSync(join(rootDir, entry.file), entry.source, 'utf8')
  }
  if (loaded.exists || result.tombstones.length > 0) {
    saveTombstones(rootDir, result.tombstones)
  }
  return 0
}

const isMain = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  process.exitCode = runBookIdsCli(process.argv.slice(2))
}
