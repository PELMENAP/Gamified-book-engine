import { execFileSync } from 'node:child_process'
import { lstatSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(fileURLToPath(import.meta.url))
const platform = process.argv[2]
const open = process.argv[3] === '--open'
const pnpm = process.env['npm_execpath']

if (!pnpm || (platform !== 'ios' && platform !== 'android') || process.argv.length !== (open ? 4 : 3)) {
  throw new Error('Use pnpm --filter @gbe/mobile probe:android or probe:ios with optional --open')
}
if (platform === 'ios' && process.platform !== 'darwin') throw new Error('The iOS probe requires macOS')
if (['GBE_RELEASE_ID', 'GBE_RELEASE_CHANNEL', 'GBE_RELEASE_TEST', 'GBE_PROBE_PLATFORM'].some(
  name => process.env[name] !== undefined,
)) throw new Error('Run the probe outside any configured release or probe environment')

const parent = join(root, 'dist', 'native-probe')
for (const path of [join(root, 'dist'), parent]) {
  if (!lstatSync(path, { throwIfNoEntry: false })) mkdirSync(path)
  if (!lstatSync(path).isDirectory()) throw new Error('Invalid probe workspace')
}
const project = join(parent, platform)
const existing = lstatSync(project, { throwIfNoEntry: false })
if (existing && !existing.isDirectory()) throw new Error('Invalid probe project')

const cap = (command: 'add' | 'sync' | 'open') => {
  execFileSync(process.execPath, [pnpm, 'exec', 'cap', command, platform], {
    cwd: root,
    env: { ...process.env, GBE_PROBE_PLATFORM: platform },
    stdio: 'inherit',
  })
}

execFileSync(process.execPath, [pnpm, '--filter', '@gbe/probe', 'build'], { cwd: root, stdio: 'inherit' })
if (!existing) cap('add')
cap('sync')
if (open) cap('open')
