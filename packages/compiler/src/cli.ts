import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runBookIdsCli } from './cli-ids.ts'
import { runCodesCli } from './codes.ts'
import { buildTestChannel } from './encrypt.ts'
import { runEditionCli } from './editions.ts'
import { runTranslationCli } from './translation-template.ts'
import { runReleaseCli } from './release.ts'
import { runChapterPipeline } from './pipeline.ts'
import type { SnapshotOptions } from './text-output.ts'

const USAGE = [
  'Usage:',
  '  book ids [bookDir] [--check]',
  '  book translations --locale=<locale> [--book=<dir>] [--chapter=<id>]',
  '  book release --book=<dir> --test-keys [--lock-iterations=<n>] [--locale=<locale>]',
  '  book codes --count=<n> --test-keys [--book=<dir>]',
  '  book lint [--book=<dir>] [--chapter=<id>] [--strict]',
  '  book lint --target=epub|print [--book=<dir>] [--locale=<locale>] [--strict]',
  '  book build --target=epub|print [--book=<dir>] [--locale=<locale>] [--strict]',
  '  book build --target=text [--book=<dir>] [--chapter=<id>] [--cards=a,b] [--laws=k=v,...]',
  '             [--decay=<n>] [--night] [--season=<name>] [--run=<n>] [--locale=<loc>] [--release] [--strict]',
  '  book build --target=encrypt --channel=web|ios|android --test-keys [--book=<dir>] [--strict] [--lock-iterations=<n>]',
  '',
].join('\n')

function parseLawsArg(raw: string): { laws: Record<string, string> } | { error: string } {
  const laws: Record<string, string> = {}
  if (raw.length === 0) return { laws }
  for (const part of raw.split(',')) {
    const eq = part.indexOf('=')
    if (eq <= 0 || eq === part.length - 1) {
      return { error: `invalid --laws entry "${part}": expected key=value` }
    }
    const key = part.slice(0, eq).trim()
    const value = part.slice(eq + 1).trim()
    if (key.length === 0 || value.length === 0) {
      return { error: `invalid --laws entry "${part}": expected key=value` }
    }
    laws[key] = value
  }
  return { laws }
}

function parseIntArg(flag: string, raw: string): { value: number } | { error: string } {
  if (!/^[0-9]+$/.test(raw)) {
    return { error: `invalid ${flag} value "${raw}": expected a non-negative integer` }
  }
  return { value: Number(raw) }
}

async function runEncryptCli(argv: readonly string[]): Promise<number> {
  const options = new Map<string, string>()
  for (const arg of argv) {
    const name = arg.split('=', 1)[0] ?? ''
    const valid = arg === '--target=encrypt' || arg === '--test-keys' || arg === '--strict' ||
      arg.startsWith('--channel=') || arg.startsWith('--book=') || /^--lock-iterations=[1-9][0-9]*$/.test(arg)
    if (!valid || options.has(name)) {
      process.stderr.write(`book build: unsupported or duplicate encryption option\n${USAGE}`)
      return 1
    }
    options.set(name, arg.slice(name.length + 1))
  }
  const channel = options.get('--channel')
  const bookDir = options.get('--book') ?? 'book'
  if (!options.has('--test-keys') || !channel || !bookDir) {
    process.stderr.write(`book build: encryption requires --channel and --test-keys\n${USAGE}`)
    return 1
  }
  try {
    const iterations = options.get('--lock-iterations')
    await buildTestChannel(process.cwd(), bookDir, channel, options.has('--strict'),
      iterations === undefined ? undefined : Number(iterations))
    process.stdout.write(`Encrypted test build: dist/${channel}\n`)
    return 0
  } catch {
    process.stderr.write('book build: encryption failed. Check channel, source, --lock-iterations, test keys and output directory.\n')
    return 1
  }
}

function runBuildCli(argv: readonly string[]): number {
  let target: 'text' | null = null
  let bookDir = 'book'
  let chapterId: string | undefined
  let release = false
  let strict = false
  const snapshot: SnapshotOptions = {}

  for (const arg of argv) {
    if (arg === '--night') {
      snapshot.night = true
    } else if (arg === '--release') {
      release = true
    } else if (arg === '--strict') {
      strict = true
    } else if (arg.startsWith('--target=')) {
      const value = arg.slice('--target='.length)
      if (value === 'text') {
        target = value
      } else {
        process.stderr.write(`book build: invalid target "${value}" (expected text or encrypt)\n`)
        return 1
      }
    } else if (arg.startsWith('--book=')) {
      bookDir = arg.slice('--book='.length)
    } else if (arg.startsWith('--chapter=')) {
      chapterId = arg.slice('--chapter='.length)
    } else if (arg.startsWith('--cards=')) {
      const raw = arg.slice('--cards='.length)
      snapshot.cards = raw.length === 0 ? [] : raw.split(',').map((item) => item.trim()).filter((item) => item.length > 0)
    } else if (arg.startsWith('--laws=')) {
      const parsed = parseLawsArg(arg.slice('--laws='.length))
      if ('error' in parsed) {
        process.stderr.write(`book build: ${parsed.error}\n`)
        return 1
      }
      snapshot.laws = parsed.laws
    } else if (arg.startsWith('--decay=')) {
      const parsed = parseIntArg('--decay', arg.slice('--decay='.length))
      if ('error' in parsed) {
        process.stderr.write(`book build: ${parsed.error}\n`)
        return 1
      }
      snapshot.decay = parsed.value
    } else if (arg.startsWith('--season=')) {
      snapshot.season = arg.slice('--season='.length)
    } else if (arg.startsWith('--run=')) {
      const parsed = parseIntArg('--run', arg.slice('--run='.length))
      if ('error' in parsed) {
        process.stderr.write(`book build: ${parsed.error}\n`)
        return 1
      }
      snapshot.runN = parsed.value
    } else if (arg.startsWith('--locale=')) {
      snapshot.locale = arg.slice('--locale='.length)
    } else {
      process.stderr.write(`book build: unknown option "${arg}"\n${USAGE}`)
      return 1
    }
  }

  if (target === null) {
    process.stderr.write(`book build: missing required --target=text\n${USAGE}`)
    return 1
  }

  const result = runChapterPipeline({
    bookDir,
    target,
    release,
    strict,
    snapshot,
    ...(chapterId !== undefined ? { chapterId } : {}),
  })

  if (result.errors.length > 0) {
    for (const error of result.errors) process.stderr.write(`${error}\n`)
    return 1
  }
  if (result.output !== null) process.stdout.write(result.output)
  return 0
}

function runLintCli(argv: readonly string[]): number {
  let bookDir = 'book'
  let chapterId: string | undefined
  let strict = false

  for (const arg of argv) {
    if (arg === '--strict') {
      strict = true
    } else if (arg.startsWith('--book=')) {
      bookDir = arg.slice('--book='.length)
    } else if (arg.startsWith('--chapter=')) {
      chapterId = arg.slice('--chapter='.length)
    } else {
      process.stderr.write(`book lint: unknown option "${arg}"\n${USAGE}`)
      return 1
    }
  }

  const result = runChapterPipeline({
    bookDir,
    target: 'text',
    strict,
    ...(chapterId !== undefined ? { chapterId } : {}),
  })

  for (const line of result.lintDiagnostics) process.stderr.write(`${line}\n`)
  if (result.lintReport !== undefined) {
    const report = result.lintReport
    const costs = report.cardCosts.map((c) => `${c.cardId}:+${c.addedWords}/-${c.removedWords}`).join(',')
    process.stdout.write(
      `lint: ${report.chapterId} variants=${report.matrix.variantsChecked}/${report.matrix.theoreticalVariants} time=${report.matrix.durationMs}ms cards=${costs}\n`,
    )
  }
  if (result.errors.length > 0) {
    if (result.lintDiagnostics.length === 0) {
      for (const error of result.errors) process.stderr.write(`${error}\n`)
    }
    return 1
  }
  return 0
}

export async function runBookCli(argv: readonly string[]): Promise<number> {
  const command = argv[0]
  if (command === undefined || command === '--help' || command === '-h') {
    process.stderr.write(USAGE)
    return command === undefined ? 1 : 0
  }
  if (command === 'ids') {
    return runBookIdsCli(argv.slice(1))
  }
  if (command === 'translations') return runTranslationCli(argv.slice(1))
  if (command === 'release') return runReleaseCli(argv.slice(1))
  if (command === 'codes') {
    return runCodesCli(argv.slice(1))
  }
  if ((command === 'lint' || command === 'build') && (argv.includes('--target=epub') || argv.includes('--target=print'))) {
    return runEditionCli(command, argv.slice(1))
  }
  if (command === 'lint') {
    return runLintCli(argv.slice(1))
  }
  if (command === 'build') {
    if (argv.includes('--target=encrypt')) return runEncryptCli(argv.slice(1))
    return runBuildCli(argv.slice(1))
  }
  process.stderr.write(`book: unknown command "${command}"\n${USAGE}`)
  return 1
}

const isMain = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  process.exitCode = await runBookCli(process.argv.slice(2))
}
