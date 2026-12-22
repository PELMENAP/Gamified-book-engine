import { createHash } from 'node:crypto'
import { lstatSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const MAX_MANIFEST_BYTES = 8 * 1024 * 1024
const SCOPE_LENGTH = 32

function ensure(root: string, components: readonly string[]): string {
  let path = root
  for (const component of components) {
    path = join(path, component)
    if (!lstatSync(path, { throwIfNoEntry: false })) mkdirSync(path, { mode: 0o700 })
    if (!lstatSync(path).isDirectory()) throw new Error('Invalid local test directory')
  }
  return path
}

function builtBook(directory: string): string | null {
  const dist = join(directory, 'dist')
  if (!lstatSync(dist, { throwIfNoEntry: false })?.isDirectory()) return null
  for (const channel of readdirSync(dist)) {
    const file = join(dist, channel, 'manifest.json')
    const info = lstatSync(file, { throwIfNoEntry: false })
    if (!info?.isFile() || info.size > MAX_MANIFEST_BYTES) continue
    const { manifest } = JSON.parse(readFileSync(file, 'utf8')) as { manifest?: unknown }
    if (typeof manifest !== 'string') throw new Error('Invalid local test build')
    const { bookId } = JSON.parse(manifest) as { bookId?: unknown }
    if (typeof bookId !== 'string') throw new Error('Invalid local test build')
    return bookId
  }
  return null
}

export function bookTestDirectory(root: string, name: string, bookId: string): string {
  const base = ensure(root, ['keys', name])
  if (builtBook(base) === bookId) return base
  return ensure(base, ['books', createHash('sha256').update(bookId).digest('hex').slice(0, SCOPE_LENGTH)])
}
