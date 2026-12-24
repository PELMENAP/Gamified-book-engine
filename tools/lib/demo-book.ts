import { cpSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { previewDemo } from '@gbe/compiler'
import { preparePwaFixture, type FixtureScope } from './pwa-fixture.ts'
import { abs } from './repo.ts'

const SHARED = ['deck.yaml', 'laws.yaml', 'previews']
const TEST_LOCK_ITERATIONS = '1000'

function latestChange(path: string): number {
  const info = statSync(path)
  if (!info.isDirectory()) return info.mtimeMs
  return readdirSync(path).reduce((latest, name) => Math.max(latest, latestChange(join(path, name))), info.mtimeMs)
}

export function assembleDemoBook(bookDir: string, target: string): void {
  const { loaded, chapters } = previewDemo(bookDir)
  const problems = [
    ...loaded.errors.map(error => `${error.file}:${error.line}: ${error.message}`),
    ...chapters.flatMap(chapterId => previewDemo(bookDir, chapterId).pipeline.errors),
  ]
  if (!loaded.book || problems.length) throw new Error(['Invalid demo', ...problems].join('\n'))
  const shared = SHARED.map(name => join(bookDir, name))
  cpSync(loaded.root, target, { recursive: true })
  SHARED.forEach((name, index) => cpSync(shared[index]!, join(target, name), { recursive: true }))
  const changed = [loaded.root, ...shared].map(latestChange)
  writeFileSync(join(target, 'book.yaml'), JSON.stringify({
    ...loaded.book, contentVersion: Math.floor(Math.max(...changed) / 1000),
  }))
}

export function withDemoBook<T>(build: (target: string, iterations: string) => T): T {
  const target = mkdtempSync(join(tmpdir(), 'gbe-demo-'))
  try {
    assembleDemoBook(abs('book'), target)
    return build(target, process.env['GBE_LOCK_ITERATIONS'] ?? TEST_LOCK_ITERATIONS)
  } finally {
    rmSync(target, { recursive: true, force: true })
  }
}

export function prepareDemoFixture(scope: FixtureScope = 'gbe-pwa-test') {
  return withDemoBook((target, iterations) => preparePwaFixture(target, iterations, scope))
}
