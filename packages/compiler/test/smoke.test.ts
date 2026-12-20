import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadBook, runChapterPipeline } from '../src/index.ts'
import type { SnapshotOptions } from '../src/index.ts'

const REPO_ROOT = join(import.meta.dirname, '..', '..', '..')
const FIXTURES_DIR = join(import.meta.dirname, 'fixtures')
const GOLDEN_DIR = join(FIXTURES_DIR, 'golden')
const CLI_PATH = join(REPO_ROOT, 'packages', 'compiler', 'src', 'cli.ts')
const UPDATE = process.env['GOLDEN_UPDATE'] === '1'

function runCli(args: readonly string[]): { status: number; stdout: string; stderr: string } {
  try {
    const stdout = execFileSync(process.execPath, [CLI_PATH, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    return { status: 0, stdout, stderr: '' }
  } catch (error) {
    const err = error as { status?: number; stdout?: string; stderr?: string }
    return { status: err.status ?? 1, stdout: err.stdout ?? '', stderr: err.stderr ?? '' }
  }
}

function assertGolden(name: string, actual: string): void {
  const path = join(GOLDEN_DIR, name)
  if (UPDATE) {
    mkdirSync(GOLDEN_DIR, { recursive: true })
    writeFileSync(path, actual, 'utf8')
  }
  expect(existsSync(path), `missing ${path}; run with GOLDEN_UPDATE=1`).toBe(true)
  expect(actual).toBe(readFileSync(path, 'utf8').replace(/\r\n/g, '\n'))
}

describe('smoke pipeline goldens on neutral fixtures', () => {
  const loaded = loadBook(FIXTURES_DIR)
  const deckCards = loaded.deck?.cards.map((card) => card.id) ?? []
  const laws = loaded.laws?.laws ?? []

  const cases: { name: string; snapshot: SnapshotOptions }[] = [
    { name: 'baseline.txt', snapshot: {} },
    ...deckCards.map((id) => ({ name: `card-${id}.txt`, snapshot: { cards: [id] } })),
    ...laws.flatMap((law) =>
      law.values.map((value) => ({ name: `law-${law.id}-${value}.txt`, snapshot: { laws: { [law.id]: value } } })),
    ),
    { name: 'decay-0.txt', snapshot: { decay: 0 } },
    { name: 'decay-max.txt', snapshot: { decay: 2 } },
    { name: 'time-night.txt', snapshot: { night: true } },
  ]

  for (const item of cases) {
    it(`matches golden ${item.name} across parse → merge → validate → lint → build`, () => {
      const result = runChapterPipeline({
        bookDir: FIXTURES_DIR,
        chapterId: 'ch01',
        target: 'text',
        snapshot: item.snapshot,
      })
      expect(result.errors).toEqual([])
      expect(result.stages).toEqual(['parse', 'merge', 'validate', 'lint', 'build'])
      expect(result.lintDiagnostics).toEqual([])
      expect(result.output).not.toBeNull()
      assertGolden(item.name, result.output!)
    })
  }

  it('keeps view card output identical to baseline and clamps decay beyond max stage', () => {
    const baseline = runChapterPipeline({ bookDir: FIXTURES_DIR, target: 'text' })
    const tone = runChapterPipeline({ bookDir: FIXTURES_DIR, target: 'text', snapshot: { cards: ['tone'] } })
    expect(tone.output).toBe(baseline.output)

    const decay2 = runChapterPipeline({ bookDir: FIXTURES_DIR, target: 'text', snapshot: { decay: 2 } })
    const decay99 = runChapterPipeline({ bookDir: FIXTURES_DIR, target: 'text', snapshot: { decay: 99 } })
    expect(decay99.output).toBe(decay2.output)
  })
})

describe('unified book CLI', () => {
  it('prints fixture text via node CLI and delegates ids --check', () => {
    const built = runCli(['build', '--target=text', `--book=${FIXTURES_DIR}`, '--chapter=ch01'])
    expect(built.status).toBe(0)
    assertGolden('baseline.txt', built.stdout)

    const variant = runCli([
      'build',
      '--target=text',
      `--book=${FIXTURES_DIR}`,
      '--cards=notes,detail',
      '--laws=axis=beta',
      '--decay=1',
      '--night',
    ])
    expect(variant.status).toBe(0)
    expect(variant.stdout).toContain('На краю стола оставлена короткая заметка.')
    expect(variant.stdout).toContain('Вдоль стены выстроились фонари.')
    expect(variant.stdout).toContain('По правилу бета запись остаётся на месте.')
    expect(variant.stdout).toContain('Во второй день.')
    expect(variant.stdout).toContain('Снаружи давно стемнело.')

    const idsCheck = runCli(['ids', FIXTURES_DIR, '--check'])
    expect(idsCheck.status).toBe(0)
  })

  it('rejects unknown cards, unknown laws and missing chapter', () => {
    expect(runCli(['build', '--target=text', `--book=${FIXTURES_DIR}`, '--cards=nope']).status).toBe(1)
    expect(runCli(['build', '--target=text', `--book=${FIXTURES_DIR}`, '--laws=axis=nope']).status).toBe(1)
    expect(runCli(['build', '--target=text', `--book=${FIXTURES_DIR}`, '--laws=nope=alpha']).status).toBe(1)
    expect(runCli(['build', '--target=text', `--book=${FIXTURES_DIR}`, '--chapter=ch99']).status).toBe(1)
  })

  it('rejects invalid target, encryption without a channel or test keys and unknown command', () => {
    expect(runCli(['build', '--target=pdf', `--book=${FIXTURES_DIR}`]).status).toBe(1)
    const encrypt = runCli(['build', '--target=encrypt', `--book=${FIXTURES_DIR}`])
    expect(encrypt.status).toBe(1)
    expect(encrypt.stderr).toContain('--channel and --test-keys')
    expect(runCli(['unknown']).status).toBe(1)
  })

  it('strictly ignores notes/ directory even when it contains broken .bmd files', () => {
    const tempBook = mkdtempSync(join(tmpdir(), 'gbe-smoke-notes-'))
    try {
      cpSync(FIXTURES_DIR, tempBook, { recursive: true })
      mkdirSync(join(tempBook, 'notes'), { recursive: true })
      writeFileSync(join(tempBook, 'notes', 'secret.bmd'), '::broken{unterminated\n', 'utf8')
      const built = runCli(['build', '--target=text', `--book=${tempBook}`, '--chapter=ch01'])
      expect(built.status).toBe(0)
      assertGolden('baseline.txt', built.stdout)
      expect(runCli(['ids', tempBook, '--check']).status).toBe(0)
    } finally {
      rmSync(tempBook, { recursive: true, force: true })
    }
  })
})
