import { execFileSync } from 'node:child_process'
import { lstatSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runPnpm } from './pnpm.ts'

const root = dirname(fileURLToPath(import.meta.url))
const channel = process.argv[2]
const open = process.argv[3] === '--open'
const pnpm = process.env['npm_execpath']
const env = process.env
const release = env['GBE_RELEASE_ID']
const product = env['GBE_STORE_PRODUCT']

function directory(path: string, create = false) {
  if (create && !lstatSync(path, { throwIfNoEntry: false })) mkdirSync(path)
  if (!lstatSync(path).isDirectory()) throw new Error('Invalid native workspace directory')
  return path
}

function run(...args: string[]) {
  execFileSync(process.execPath, args, { cwd: root, env, stdio: 'inherit', windowsHide: true })
}

if (!pnpm || (channel !== 'android' && channel !== 'ios') || process.argv.length !== (open ? 4 : 3)) {
  throw new Error('Use pnpm --filter @gbe/mobile sync:android or sync:ios with optional --open')
}
if (channel === 'ios' && process.platform !== 'darwin') throw new Error('iOS requires macOS')
if (env['GBE_PROBE_PLATFORM'] !== undefined) throw new Error('Use a clean reader environment')
if (product !== undefined && !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,255}$/.test(product)) throw new Error('Invalid product')
if (product && channel === 'android' && !/^[A-Za-z0-9+/]{128,2048}={0,2}$/.test(env['GBE_PLAY_PUBLIC_KEY'] ?? '')) {
  throw new Error('Missing Play public key')
}
const dist = directory(join(root, 'dist'), true)
const parent = product ? directory(join(dist, 'native-store'), true) : root
const project = join(parent, channel)
const existing = lstatSync(project, { throwIfNoEntry: false })
if (existing && !existing.isDirectory()) throw new Error('Invalid native project')

if (release !== undefined) {
  if (!/^release-[A-Za-z0-9]{6}$/.test(release) || env['GBE_RELEASE_TEST'] !== '1' ||
      env['GBE_RELEASE_CHANNEL'] !== channel) throw new Error('Invalid test release handoff')
  const base = directory(join(directory(resolve(root, '../../dist')), release))
  const output = directory(join(base, channel))
  const descriptor = join(base, channel + '.profile.json')
  if (!lstatSync(descriptor).isFile() || !lstatSync(join(output, 'index.html')).isFile() ||
      !lstatSync(join(output, 'packs')).isDirectory()) throw new Error('Incomplete test resources')
  const profile: unknown = JSON.parse(readFileSync(descriptor, 'utf8'))
  if (!profile || typeof profile !== 'object' || !('channel' in profile) || profile.channel !== channel ||
      !('product' in profile) || profile.product !== (product ?? null) ||
      Boolean(product) !== Boolean(lstatSync(join(output, 'preview'), { throwIfNoEntry: false })?.isDirectory())) {
    throw new Error('Mismatched test release profile')
  }
} else {
  if (env['GBE_RELEASE_CHANNEL'] !== undefined || env['GBE_RELEASE_TEST'] !== undefined) {
    throw new Error('Incomplete test release environment')
  }
  run('build.ts', channel)
}
if (!existing) runPnpm(pnpm, ['exec', 'cap', 'add', channel])
run('prepare-native.ts', channel)
runPnpm(pnpm, ['exec', 'cap', 'sync', channel])
if (open) runPnpm(pnpm, ['exec', 'cap', 'open', channel])
