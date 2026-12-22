import { execFileSync } from 'node:child_process'
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { fixtureFragments, scanStorage } from './leakcheck.ts'
import { activateFixture } from './lib/activate-fixture.ts'
import { pwaFixtureRoot } from './lib/pwa-fixture.ts'
import { collectStorage, waitForStorage } from './lib/reader-storage.ts'
import { startPart } from './lib/reading.ts'
import { abs, report } from './lib/repo.ts'
import { startServer, stopServer } from './lib/static-server.ts'
import { launchBrowser } from './lib/browser.ts'

const original = 'деревянный стол'
const revised = 'дубовый письменный стол'
let step = 'preparing an isolated test update'

function revise(path: string, from: string, to: string): void {
  const source = readFileSync(path, 'utf8')
  if (!source.includes(from)) throw new Error('Unexpected compiler fixture')
  writeFileSync(path, source.replace(from, to))
}

function buildUpdate(root: string): string {
  const keys = join(pwaFixtureRoot(), 'keys', 'gbe-test')
  const files = readdirSync(keys, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /^[0-9a-f]{64}\.test\.json$/.test(entry.name))
  if (!files.length) throw new Error('Expected the PWA fixture key')
  const target = join(root, 'keys', 'gbe-test')
  mkdirSync(target, { recursive: true, mode: 0o700 })
  for (const key of files) copyFileSync(join(keys, key.name), join(target, key.name))
  const source = join(root, 'fixture')
  cpSync(abs('packages/compiler/test/fixtures'), source, { recursive: true })
  revise(join(source, 'book.yaml'), 'contentVersion: 1', 'contentVersion: 2')
  revise(join(source, 'parts/01/ch01/s01.bmd'), original, revised)
  execFileSync(process.execPath, [
    abs('packages/compiler/src/cli.ts'), 'build', '--target=encrypt', '--channel=web', '--test-keys', '--book=' + source,
  ], { cwd: root, stdio: 'pipe' })
  return join(root, 'dist', 'web')
}

async function checkText(page: Page, expected: string): Promise<void> {
  const first = page.locator('.gbe-block').first()
  await first.waitFor()
  if (!(await first.textContent())?.includes(expected)) throw new Error('Unexpected displayed edition')
}

async function back(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'К началу' }).click()
  await page.locator('#gbe-book-title').waitFor()
  if (!(await waitForStorage(page, (storage) => storage.saves > 0)).saves) throw new Error('Missing saved position')
}

async function open(page: Page, expected: string): Promise<void> {
  await page.locator('#gbe-read').click()
  await page.locator('.gbe-block, .gbe-table').first().waitFor()
  if (await page.locator('.gbe-table').count() > 0) await startPart(page)
  await checkText(page, expected)
}

async function resumeOffline(page: Page, expected: string): Promise<void> {
  await page.context().setOffline(true)
  await page.reload({ waitUntil: 'load' })
  await page.getByRole('button', { name: 'Продолжить', exact: true }).waitFor()
  await open(page, expected)
}

async function scenario(root: string): Promise<void> {
  const update = buildUpdate(root)
  const site = join(root, 'site')
  const packs = join(site, 'packs')
  cpSync(abs('dist/pwa'), site, { recursive: true })
  const { server, url } = await startServer(site)
  try {
    step = 'launching Chromium'
    const browser = await launchBrowser()
    try {
      const page = await browser.newPage()
      page.setDefaultTimeout(10000)
      let failed = false
      let activations = 0
      page.on('pageerror', () => { failed = true })
      page.on('request', (req) => {
        const path = new URL(req.url()).pathname
        if (path.startsWith('/v/')) activations++
        if (/^\/packs\/(meta|ch\d+)\.json$/.test(path)) failed = true
      })
      step = 'activating and installing the worker'
      await page.goto(url)
      await activateFixture(page)
      await page.waitForFunction('navigator.serviceWorker.getRegistration().then(r => r?.active?.state === "activated")')
      step = 'reading the original chapter'
      await open(page, original)
      await back(page)
      step = 'restoring the first edition offline'
      await resumeOffline(page, original)
      await page.context().setOffline(false)
      step = 'rejecting an incomplete update'
      copyFileSync(join(update, 'manifest.json'), join(packs, 'manifest.json'))
      await back(page)
      await open(page, original)
      step = 'applying the complete update on the next open'
      cpSync(update, packs, { recursive: true })
      await checkText(page, original)
      await back(page)
      await open(page, revised)
      await back(page)
      step = 'restoring the updated edition offline'
      await resumeOffline(page, revised)
      step = 'checking cached responses and saved progress'
      const storage = await page.evaluate(collectStorage)
      const leaks = scanStorage(storage, [...fixtureFragments(), revised])
      if (leaks.length || !storage.responses || storage.cached.some((v) => v.startsWith(url + 'v/'))) failed = true
      if (failed || activations !== 1) throw new Error('Invalid offline reader state')
    } finally {
      await browser.close()
    }
  } finally {
    await stopServer(server)
  }
}

async function main(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'gbe-offline-'))
  try {
    await scenario(root)
    report('offline', [])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

if (import.meta.main) main().catch(() => report('offline', ['Failed while ' + step]))
