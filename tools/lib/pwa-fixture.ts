import { execFileSync } from 'node:child_process'
import { lstatSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { abs, ROOT } from './repo.ts'

const release = process.env['GBE_RELEASE_TEST'] === '1'
export const pwaFixtureRoot = abs(release ? 'keys/gbe-release-test' : 'keys/gbe-pwa-test')
const salesDir = join(pwaFixtureRoot, 'keys', 'gbe-test')
const webDir = join(pwaFixtureRoot, 'dist', 'web')
const activationDir = join(webDir, 'v')

function salesFiles() {
  return readdirSync(salesDir, { withFileTypes: true })
    .filter(file => file.isFile() && file.name.endsWith('.test.sales.txt'))
}

export function pwaSalesPath(): string {
  const [file, other] = salesFiles()
  if (!file || other) throw new Error('Expected one PWA test sales export')
  return join(salesDir, file.name)
}

export function preparePwaFixture(bookDir = resolve(ROOT, process.env['GBE_BOOK_DIR'] ?? 'packages/compiler/test/fixtures')) {
  for (const dir of [abs('keys'), pwaFixtureRoot]) {
    if (!lstatSync(dir, { throwIfNoEntry: false })) mkdirSync(dir, { mode: 0o700 })
    if (!lstatSync(dir).isDirectory()) throw new Error('Invalid PWA test directory')
  }
  const run = (...args: string[]) => execFileSync(process.execPath, [
    abs('packages/compiler/src/cli.ts'), ...args, `--book=${bookDir}`, '--test-keys',
  ], { cwd: pwaFixtureRoot, stdio: ['ignore', 'ignore', 'inherit'] })
  const count = process.env['GBE_LOCK_ITERATIONS']
  run('build', '--target=encrypt', '--channel=web', ...(count ? ['--lock-iterations=' + count] : []))
  if (!salesFiles().length) run('codes', '--count=1')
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
  const { bookId } = JSON.parse(manifest) as { bookId: string }
  const jwk = readFileSync(join(webDir, 'signing-public.jwk.json'), 'utf8')
  const { kty, crv, x, y, kid } = JSON.parse(jwk) as JsonWebKey & { kid: string }
  return { files, trust: { bookId, publicKey: { kty, crv, x, y, kid } }, sales: pwaSalesPath() }
}
