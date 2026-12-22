import { spawn } from 'node:child_process'
import { lstatSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { MAX_LOCK_ITERATIONS } from '@gbe/crypto'
import { loadBook } from './book-loader.ts'
import { compileEdition, selectEditionLocale } from './editions.ts'
import { renderEpub } from './epub.ts'
import { renderTypst } from './typst.ts'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const USAGE = 'Usage: book release --book=<dir> --test-keys [--lock-iterations=<n>] [--locale=<locale>]\n'

function parseRelease(argv: readonly string[]) {
  let book: string | undefined
  let testKeys = false
  let iterations: string | undefined
  let locale: string | undefined
  for (const arg of argv) {
    if (arg === '--test-keys' && !testKeys) testKeys = true
    else if (arg.startsWith('--book=') && book === undefined) book = arg.slice('--book='.length)
    else if (arg.startsWith('--locale=') && locale === undefined) locale = arg.slice('--locale='.length)
    else if (/^--lock-iterations=[1-9][0-9]*$/.test(arg) && iterations === undefined) {
      iterations = arg.slice('--lock-iterations='.length)
      if (Number(iterations) > MAX_LOCK_ITERATIONS) return null
    } else return null
  }
  if (!book?.trim() || !testKeys || book.includes('\0')) return null
  return { book: resolve(ROOT, book), iterations, locale }
}

function outputRoot(folder: string) {
  const path = join(ROOT, folder)
  if (!lstatSync(path, { throwIfNoEntry: false })) mkdirSync(path, { mode: 0o700 })
  if (!lstatSync(path).isDirectory()) throw new Error('Invalid release directory')
  return path
}

function buildResources(channel: 'web' | 'ios' | 'android', env: NodeJS.ProcessEnv): Promise<void> {
  const script = channel === 'web' ? join(ROOT, 'tools', 'pwa-build.ts') : join(ROOT, 'apps', 'mobile', 'build.ts')
  const command = channel === 'web' ? 'build' : channel
  return new Promise((accept, reject) => {
    const child = spawn(process.execPath, [script, command], {
      cwd: ROOT,
      env: { ...env, GBE_RELEASE_CHANNEL: channel },
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'inherit', 'inherit'],
    })
    child.once('error', reject)
    child.once('close', code => {
      if (code === 0) accept()
      else reject(new Error('Resource build failed'))
    })
  })
}

export async function runReleaseCli(argv: readonly string[]): Promise<number> {
  const options = parseRelease(argv)
  if (!options) {
    process.stderr.write(USAGE)
    return 1
  }
  let stage = 'preparation'
  try {
    if (!lstatSync(options.book).isDirectory()) throw new Error('Missing book')
    if (options.locale !== undefined) {
      stage = 'static edition locale'
      const loaded = loadBook(options.book)
      if (!loaded.book || loaded.errors.length) throw new Error('Invalid book metadata')
      selectEditionLocale(loaded.book, 'print', options.locale)
      stage = 'preparation'
    }
    const resources = mkdtempSync(join(outputRoot('dist'), 'release-'))
    const id = basename(resources)
    const editions = join(outputRoot('editions-out'), id)
    mkdirSync(editions, { mode: 0o700 })
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      GBE_BOOK_DIR: options.book,
      GBE_RELEASE_TEST: '1',
      GBE_RELEASE_ID: id,
    }
    if (options.iterations) env['GBE_LOCK_ITERATIONS'] = options.iterations
    else delete env['GBE_LOCK_ITERATIONS']
    process.stdout.write('Local test release ' + id + '. Losing MASTER makes compatible updates impossible.\n')
    for (const channel of ['web', 'ios', 'android'] as const) {
      stage = channel
      await buildResources(channel, env)
    }
    for (const target of ['print', 'epub'] as const) {
      stage = target
      const selected = compileEdition(options.book, target, false, options.locale)
      if (selected.fallbackBlocks) {
        process.stderr.write(target + ' source blocks without a current translation for ' + selected.locale + ': ' +
          selected.fallbackBlocks + '\n')
      }
      const data = target === 'epub' ? renderEpub(selected) : renderTypst(selected)
      const path = join(editions, target)
      mkdirSync(path, { mode: 0o700 })
      writeFileSync(join(path, target === 'epub' ? 'book.epub' : 'book.typ'), data, { mode: 0o600, flag: 'wx' })
    }
    process.stdout.write([
      'Local test release complete. No publication or native signing.',
      'Web: dist/' + id + '/web',
      'iOS resources: dist/' + id + '/ios',
      'Android resources: dist/' + id + '/android',
      ...(options.locale ? ['Static edition locale: ' + options.locale] : []),
      'Print: editions-out/' + id + '/print/book.typ',
      'EPUB: editions-out/' + id + '/epub/book.epub',
      '',
    ].join('\n'))
    return 0
  } catch {
    process.stderr.write('Local test release stopped at ' + stage + '. Treat all outputs from this run as incomplete.\n')
    return 1
  }
}
