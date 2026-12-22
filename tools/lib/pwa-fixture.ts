import { execFileSync } from 'node:child_process'
import { lstatSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { bookTestDirectory, loadBook } from '@gbe/compiler'
import { abs, ROOT } from './repo.ts'

const release = process.env['GBE_RELEASE_TEST'] === '1'

export function selectedBookDir(): string {
  return resolve(ROOT, process.env['GBE_BOOK_DIR'] ?? 'packages/compiler/test/fixtures')
}

export type FixtureScope = 'gbe-pwa-test' | 'gbe-store-test'

export function pwaFixtureRoot(bookDir = selectedBookDir(), scope: FixtureScope = 'gbe-pwa-test'): string {
  const { book, errors } = loadBook(bookDir)
  if (!book || errors.length) throw new Error('Invalid PWA test book')
  return bookTestDirectory(ROOT, release ? 'gbe-release-test' : scope, book.id)
}

function salesFiles(root: string): string[] {
  const directory = join(root, 'keys', 'gbe-test')
  return readdirSync(directory, { withFileTypes: true })
    .filter(file => file.isFile() && file.name.endsWith('.test.sales.txt'))
    .map(file => join(directory, file.name))
}

export function pwaSalesPath(root = pwaFixtureRoot()): string {
  const [file, other] = salesFiles(root)
  if (!file || other) throw new Error('Expected one PWA test sales export')
  return file
}

export function preparePwaFixture(
  bookDir = selectedBookDir(), lockIterations = process.env['GBE_LOCK_ITERATIONS'],
  scope: FixtureScope = 'gbe-pwa-test',
) {
  const root = pwaFixtureRoot(bookDir, scope)
  const webDir = join(root, 'dist', 'web')
  const activationDir = join(webDir, 'v')
  const run = (...args: string[]) => execFileSync(process.execPath, [
    abs('packages/compiler/src/cli.ts'), ...args, `--book=${bookDir}`, '--test-keys',
  ], { cwd: root, stdio: ['ignore', 'ignore', 'inherit'] })
  run('build', '--target=encrypt', '--channel=web', ...(lockIterations ? ['--lock-iterations=' + lockIterations] : []))
  if (!salesFiles(root).length) run('codes', '--count=1')
  if (!lstatSync(activationDir).isDirectory()) throw new Error('Invalid PWA activation directory')
  const [activation, other] = readdirSync(activationDir, { withFileTypes: true })
  if (other || !activation?.isFile() || !/^[0-9a-f]{64}\.bin$/.test(activation.name)) {
    throw new Error('Expected one test activation file')
  }
  const files = new Map<string, Buffer>()
  files.set(`v/${activation.name}`, readFileSync(join(activationDir, activation.name)))
  for (const file of readdirSync(webDir, { withFileTypes: true })) {
    if (file.isFile() && /^(?:manifest\.json|channel\.json|keyring\.bin|[a-z2-7]{26}\.bin)$/.test(file.name)) {
      files.set(`packs/${file.name}`, readFileSync(join(webDir, file.name)))
    }
  }
  const { manifest } = JSON.parse(readFileSync(join(webDir, 'manifest.json'), 'utf8')) as { manifest: string }
  const { bookId, contentVersion } = JSON.parse(manifest) as { bookId: string; contentVersion: number }
  const jwk = readFileSync(join(webDir, 'signing-public.jwk.json'), 'utf8')
  const { kty, crv, x, y, kid } = JSON.parse(jwk) as JsonWebKey & { kid: string }
  return { root, contentVersion, files, trust: { bookId, publicKey: { kty, crv, x, y, kid } }, sales: pwaSalesPath(root) }
}
