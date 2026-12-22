import { statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import AxeBuilder from '@axe-core/playwright'
import type { Browser, Page } from 'playwright'
import { startServer, stopServer } from './lib/static-server.ts'
import { launchBrowser } from './lib/browser.ts'
import { activateFixture } from './lib/activate-fixture.ts'
import { startPart } from './lib/reading.ts'

export interface ScreenCheckResult {
  screen: string
  axeViolations: string[]
  smallTargets: string[]
}

const MIN_TARGET_PX = 44

const CHECK_TARGETS_SCRIPT = `
(() => {
  const d = globalThis.document;
  const items = Array.from(d.querySelectorAll('button, select, summary, textarea, a[href], input:not([type="file"]), label.gbe-file-label'));
  const small = [];
  for (const el of items) {
    const toggle = el.matches('input[type="checkbox"], input[type="radio"]');
    const rect = ((toggle && el.closest('label')) || el).getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) continue;
    if (rect.width < ${MIN_TARGET_PX} || rect.height < ${MIN_TARGET_PX}) {
      small.push((el.textContent || el.tagName).trim().slice(0, 40) + ':' + Math.round(rect.width) + 'x' + Math.round(rect.height));
    }
  }
  return small;
})()
`

const OPEN_DETAILS_SCRIPT = `
globalThis.document.querySelectorAll('details').forEach((el) => { el.open = true })
`

const FINISH_ANIMATIONS_SCRIPT = `
Promise.allSettled(globalThis.document.getAnimations().map((animation) => animation.finished)).then(() => undefined)
`

const CHECK_LANDMARKS_SCRIPT = `
(() => {
  const d = globalThis.document;
  return {
    hasMain: d.querySelector('main') !== null,
    hasH1: d.querySelector('h1') !== null,
    hasPoliteLive: d.querySelector('[role="status"][aria-live="polite"]') !== null,
  };
})()
`

export const INIT_CSP_SCRIPT = `
(() => {
  const w = globalThis;
  w.__gbeCspViolations = [];
  w.addEventListener('securitypolicyviolation', (event) => {
    w.__gbeCspViolations.push(event.violatedDirective + ':' + (event.blockedURI || 'inline'));
  });
})();
`

export async function inspectScreen(page: Page, screen: string): Promise<ScreenCheckResult> {
  await page.evaluate(OPEN_DETAILS_SCRIPT)
  await page.evaluate(FINISH_ANIMATIONS_SCRIPT)
  const axe = await new AxeBuilder({ page }).analyze()
  const axeViolations = axe.violations.map((v) => `${v.id} (${v.impact ?? 'unknown'}, ${v.nodes.length} node(s))`)
  const smallTargets = (await page.evaluate(CHECK_TARGETS_SCRIPT)) as string[]
  return { screen, axeViolations, smallTargets }
}

export async function runA11yCheck(dir = 'dist/pwa'): Promise<void> {
  const rootDir = resolve(dir)
  if (!statSync(join(rootDir, 'index.html')).isFile()) {
    throw new Error(`missing index.html in ${rootDir}; build @gbe/pwa first`)
  }
  const { server, url } = await startServer(rootDir)
  let browser: Browser | null = null
  const consoleErrors: string[] = []
  const pageErrors: string[] = []

  try {
    browser = await launchBrowser()
    const context = await browser.newContext({ viewport: { width: 412, height: 915 } })
    const page = await context.newPage()
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text())
    })
    page.on('pageerror', (err) => {
      pageErrors.push(err.message)
    })
    await page.addInitScript(INIT_CSP_SCRIPT)
    await page.goto(url, { waitUntil: 'load' })
    const results: ScreenCheckResult[] = []
    await page.getByLabel('Код активации', { exact: true }).waitFor()
    results.push(await inspectScreen(page, 'activation'))
    await activateFixture(page)
    await page.locator('.gbe-card').waitFor({ state: 'visible' })
    results.push(await inspectScreen(page, 'disclosure'))

    await page.keyboard.press('Tab')
    const focusedTag = (await page.evaluate('globalThis.document.activeElement?.tagName || ""')) as string
    if (focusedTag !== 'BUTTON') {
      throw new Error(`expected Tab to focus a BUTTON on disclosure screen, got ${focusedTag}`)
    }

    await page.getByRole('button', { name: 'Читать', exact: true }).click()
    await page.getByRole('heading', { name: 'Карты перед частью 1' }).waitFor({ state: 'visible' })
    results.push(await inspectScreen(page, 'cards'))

    await startPart(page)
    await page.locator('.gbe-block').first().waitFor({ state: 'visible' })
    results.push(await inspectScreen(page, 'reader'))

    await page.getByRole('button', { name: 'Настройки' }).click()
    await page.getByRole('heading', { name: 'Настройки' }).waitFor({ state: 'visible' })
    results.push(await inspectScreen(page, 'settings'))

    await page.getByRole('button', { name: 'Сообщить об ошибке' }).click()
    await page.getByRole('dialog', { name: 'Отчёт об ошибке' }).waitFor({ state: 'visible' })
    results.push(await inspectScreen(page, 'error-dialog'))
    await page.getByRole('dialog', { name: 'Отчёт об ошибке' }).getByRole('button', { name: 'Закрыть' }).click()

    await page.getByRole('button', { name: /Режим скринридера/ }).click()
    await page.getByRole('button', { name: 'Закрыть' }).click()
    await page.locator('.gbe-block').first().waitFor({ state: 'visible' })
    results.push(await inspectScreen(page, 'reader-sr-mode'))

    const landmarks = (await page.evaluate(CHECK_LANDMARKS_SCRIPT)) as {
      hasMain: boolean
      hasH1: boolean
      hasPoliteLive: boolean
    }
    if (!landmarks.hasMain) throw new Error('missing <main> landmark')
    if (!landmarks.hasH1) throw new Error('missing <h1> heading in reader screen-reader mode')
    if (!landmarks.hasPoliteLive) throw new Error('missing polite live region ([role="status"][aria-live="polite"])')

    const cspViolations = (await page.evaluate('globalThis.__gbeCspViolations || []')) as string[]
    const errors: string[] = []
    for (const r of results) {
      console.log(`a11y [${r.screen}]: axe=${r.axeViolations.length}, smallTargets=${r.smallTargets.length}`)
      if (r.axeViolations.length > 0) errors.push(`${r.screen} axe: ${r.axeViolations.join('; ')}`)
      if (r.smallTargets.length > 0) errors.push(`${r.screen} targets <44px: ${r.smallTargets.join('; ')}`)
    }
    if (cspViolations.length > 0) errors.push(`CSP violations: ${cspViolations.join('; ')}`)
    if (consoleErrors.length > 0) errors.push(`console errors: ${consoleErrors.join('; ')}`)
    if (pageErrors.length > 0) errors.push(`page errors: ${pageErrors.join('; ')}`)
    if (errors.length > 0) throw new Error(errors.join('\n'))
    console.log(`a11y: ok (0 violations across ${results.length} screens, landmarks + live region ok, keyboard reachable, targets >= 44px, 0 CSP/console errors)`)
  } finally {
    if (browser !== null) await browser.close()
    await stopServer(server)
  }
}

const isMain = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  runA11yCheck(process.argv[2]).catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : String(err))
    process.exitCode = 1
  })
}
