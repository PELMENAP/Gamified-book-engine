import { readFileSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { extname, join, normalize, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import AxeBuilder from '@axe-core/playwright'
import { chromium } from 'playwright'
import type { Page } from 'playwright'

interface ScreenCheckResult {
  screen: string
  axeViolations: string[]
  smallTargets: string[]
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
}

const MIN_TARGET_PX = 44

function createStaticServer(rootDir: string): Server {
  const rootPrefix = rootDir.endsWith(sep) ? rootDir : `${rootDir}${sep}`
  return createServer((req: IncomingMessage, res: ServerResponse) => {
    const rawUrl = req.url ?? '/'
    const pathPart = rawUrl.split('?')[0] ?? '/'
    const decoded = decodeURIComponent(pathPart)
    const relPath = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '')
    const fullPath = resolve(rootDir, normalize(relPath))
    if (fullPath !== rootDir && !fullPath.startsWith(rootPrefix)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('Forbidden')
      return
    }
    try {
      const stats = statSync(fullPath)
      if (!stats.isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
        res.end('Not Found')
        return
      }
      const ext = extname(fullPath).toLowerCase()
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      })
      res.end(readFileSync(fullPath))
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('Not Found')
    }
  })
}

async function startServer(rootDir: string): Promise<{ server: Server; url: string }> {
  const server = createStaticServer(rootDir)
  await new Promise<void>((res, rej) => {
    server.once('error', rej)
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', rej)
      res()
    })
  })
  const addr = server.address() as AddressInfo
  return { server, url: `http://127.0.0.1:${addr.port}/` }
}

async function stopServer(server: Server): Promise<void> {
  await new Promise<void>((res) => {
    server.close(() => res())
  })
}

const CHECK_TARGETS_SCRIPT = `
(() => {
  const d = globalThis.document;
  const items = Array.from(d.querySelectorAll('button, select, label.gbe-file-label'));
  const small = [];
  for (const el of items) {
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) continue;
    if (rect.width < ${MIN_TARGET_PX} || rect.height < ${MIN_TARGET_PX}) {
      small.push((el.textContent || el.tagName).trim().slice(0, 40) + ':' + Math.round(rect.width) + 'x' + Math.round(rect.height));
    }
  }
  return small;
})()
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

const INIT_CSP_SCRIPT = `
(() => {
  const w = globalThis;
  w.__gbeCspViolations = [];
  w.addEventListener('securitypolicyviolation', (event) => {
    w.__gbeCspViolations.push(event.violatedDirective + ':' + (event.blockedURI || 'inline'));
  });
})();
`

async function inspectScreen(page: Page, screen: string): Promise<ScreenCheckResult> {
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
  let browser: Awaited<ReturnType<typeof chromium.launch>> | null = null
  const consoleErrors: string[] = []
  const pageErrors: string[] = []

  try {
    browser = await chromium.launch({ headless: true })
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
    await page.locator('.gbe-card').waitFor({ state: 'visible' })

    const results: ScreenCheckResult[] = []
    results.push(await inspectScreen(page, 'disclosure'))

    await page.keyboard.press('Tab')
    const focusedTag = (await page.evaluate('globalThis.document.activeElement?.tagName || ""')) as string
    if (focusedTag !== 'BUTTON') {
      throw new Error(`expected Tab to focus a BUTTON on disclosure screen, got ${focusedTag}`)
    }

    await page.getByRole('button', { name: /Карты/ }).click()
    await page.getByRole('heading', { name: 'Выбор карт' }).waitFor({ state: 'visible' })
    results.push(await inspectScreen(page, 'cards'))

    await page.getByRole('button', { name: 'Продолжить' }).click()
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
    console.log('a11y: ok (0 violations across 6 screens, landmarks + live region ok, keyboard reachable, targets >= 44px, 0 CSP/console errors)')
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
