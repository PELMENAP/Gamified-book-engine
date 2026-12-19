import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { dirname, extname, join, normalize, resolve, sep } from 'node:path'
import { performance } from 'node:perf_hooks'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

interface CliOptions {
  dir: string
  jsonOut: string | null
}

interface ScrollProbeResult {
  longtaskSupported: boolean
  longestTaskMs: number | null
  longtaskCount: number
  scrollSteps: number
  domNodeCountBefore: number
  domNodeCountAfter: number
  heapBeforeBytes: number | null
  heapAfterBytes: number | null
  heapDeltaBytes: number | null
}

interface InputProbeResult {
  clicksUsed: number
  revealedBefore: number
  revealedAfter: number
  latencyMs: number | null
}

interface BenchmarkReport {
  timestamp: string
  environment: {
    kind: 'desktop-headless'
    platform: string
    nodeVersion: string
    browserVersion: string
    note: string
  }
  distDir: string
  coldStartToDisclosureMs: number
  chapterOpenMs: number
  inputToNextParagraphMs: number | null
  inputClicksUsed: number
  blockCount: number
  longestScrollTaskMs: number | null
  longtaskSupported: boolean
  longtaskCount: number
  scrollSteps: number
  domNodeCountBeforeScroll: number
  domNodeCountAfterScroll: number
  heapBeforeScrollBytes: number | null
  heapAfterScrollBytes: number | null
  heapDeltaBytes: number | null
  positionSurvivedReload: boolean
  cspViolations: string[]
  consoleErrors: string[]
  pageErrors: string[]
  budgetsHint: {
    desktopHintOnly: true
    coldStartLimitMs: number
    chapterOpenLimitMs: number
    inputToNextParagraphLimitMs: number
    longestScrollTaskLimitMs: number
  }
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
  '.txt': 'text/plain; charset=utf-8',
}

const BUDGET_COLD_START_MS = 2000
const BUDGET_CHAPTER_OPEN_MS = 100
const BUDGET_INPUT_MS = 50
const BUDGET_SCROLL_TASK_MS = 50

function parseArgs(argv: readonly string[]): CliOptions {
  let dir = 'dist/pwa'
  let jsonOut: string | null = null
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--dir') {
      const value = argv[i + 1]
      if (value === undefined || value.length === 0) throw new Error('--dir requires a path')
      dir = value
      i++
    } else if (arg === '--json') {
      const value = argv[i + 1]
      if (value === undefined || value.length === 0) throw new Error('--json requires a path')
      jsonOut = value
      i++
    } else {
      throw new Error(`unknown option: ${arg}`)
    }
  }
  return { dir: resolve(dir), jsonOut: jsonOut === null ? null : resolve(jsonOut) }
}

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
      const contentType = MIME_TYPES[ext] ?? 'application/octet-stream'
      res.writeHead(200, {
        'Content-Type': contentType,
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

const INIT_CSP_AND_LONGTASK_SCRIPT = `
(() => {
  const w = globalThis;
  w.__gbeCspViolations = [];
  w.__gbeLongtasks = [];
  w.__gbeLongtaskSupported = false;
  w.addEventListener('securitypolicyviolation', (event) => {
    w.__gbeCspViolations.push(event.violatedDirective + ':' + (event.blockedURI || 'inline'));
  });
  try {
    if (typeof w.PerformanceObserver === 'function') {
      const types = w.PerformanceObserver.supportedEntryTypes;
      if (Array.isArray(types) && types.includes('longtask')) {
        w.__gbeLongtaskSupported = true;
        const obs = new w.PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            w.__gbeLongtasks.push(entry.duration);
          }
        });
        obs.observe({ type: 'longtask', buffered: true });
      }
    }
  } catch {
    w.__gbeLongtaskSupported = false;
  }
})();
`

const MEASURE_INPUT_PARAGRAPH_SCRIPT = `
(async () => {
  const host = globalThis.document.querySelector('.gbe-reader');
  if (!host) return { clicksUsed: 0, revealedBefore: 0, revealedAfter: 0, latencyMs: null };
  const countRevealed = () => globalThis.document.querySelectorAll('.gbe-block.is-revealed').length;
  const total = globalThis.document.querySelectorAll('.gbe-block').length;
  const revealedBefore = countRevealed();
  if (total <= revealedBefore) return { clicksUsed: 0, revealedBefore, revealedAfter: revealedBefore, latencyMs: null };
  let clicksUsed = 0;
  let lastLatency = null;
  const nextFrame = () => new Promise((res) => globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(res)));
  while (countRevealed() === revealedBefore && clicksUsed < 24) {
    const t0 = globalThis.performance.now();
    host.dispatchEvent(new globalThis.MouseEvent('click', { bubbles: true }));
    await nextFrame();
    lastLatency = globalThis.performance.now() - t0;
    clicksUsed++;
  }
  return {
    clicksUsed,
    revealedBefore,
    revealedAfter: countRevealed(),
    latencyMs: lastLatency === null ? null : Math.round(lastLatency * 100) / 100,
  };
})()
`

const MEASURE_SCROLL_SCRIPT = `
(async () => {
  const w = globalThis;
  const d = w.document;
  const readHeap = () => {
    const mem = w.performance && w.performance.memory;
    return mem && typeof mem.usedJSHeapSize === 'number' ? mem.usedJSHeapSize : null;
  };
  w.__gbeLongtasks = [];
  const domNodeCountBefore = d.getElementsByTagName('*').length;
  const heapBeforeBytes = readHeap();
  const maxScroll = Math.max(0, d.documentElement.scrollHeight - w.innerHeight);
  const steps = 20;
  const nextFrame = () => new Promise((res) => w.requestAnimationFrame(() => res()));
  for (let i = 1; i <= steps; i++) {
    w.scrollTo(0, Math.round((maxScroll * i) / steps));
    await nextFrame();
  }
  for (let i = steps - 1; i >= 0; i--) {
    w.scrollTo(0, Math.round((maxScroll * i) / steps));
    await nextFrame();
  }
  await nextFrame();
  const domNodeCountAfter = d.getElementsByTagName('*').length;
  const heapAfterBytes = readHeap();
  const tasks = Array.isArray(w.__gbeLongtasks) ? w.__gbeLongtasks : [];
  let maxTask = 0;
  for (let i = 0; i < tasks.length; i++) {
    if (tasks[i] > maxTask) maxTask = tasks[i];
  }
  return {
    longtaskSupported: w.__gbeLongtaskSupported === true,
    longestTaskMs: w.__gbeLongtaskSupported === true ? Math.round(maxTask * 100) / 100 : null,
    longtaskCount: tasks.length,
    scrollSteps: steps * 2,
    domNodeCountBefore,
    domNodeCountAfter,
    heapBeforeBytes,
    heapAfterBytes,
    heapDeltaBytes: heapBeforeBytes !== null && heapAfterBytes !== null ? heapAfterBytes - heapBeforeBytes : null,
  };
})()
`

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

function printSummary(report: BenchmarkReport): void {
  const lines = [
    'PWA Benchmark (DESKTOP/HEADLESS HINT ONLY — NOT AN ANDROID DEVICE GATE)',
    `  Browser: Chromium ${report.environment.browserVersion} (${report.environment.platform})`,
    `  Cold start to disclosure:   ${report.coldStartToDisclosureMs} ms (limit hint: ${report.budgetsHint.coldStartLimitMs} ms)`,
    `  Chapter open (click->DOM):  ${report.chapterOpenMs} ms (limit hint: ${report.budgetsHint.chapterOpenLimitMs} ms)`,
    `  Input->next para (para):    ${report.inputToNextParagraphMs ?? 'n/a'} ms in ${report.inputClicksUsed} click(s) (limit hint: ${report.budgetsHint.inputToNextParagraphLimitMs} ms)`,
    `  Longest scroll task:        ${report.longestScrollTaskMs ?? 'unsupported'} ms (${report.longtaskCount} task(s), limit hint: ${report.budgetsHint.longestScrollTaskLimitMs} ms)`,
    `  Blocks rendered:            ${report.blockCount}`,
    `  DOM nodes (before->after):  ${report.domNodeCountBeforeScroll} -> ${report.domNodeCountAfterScroll}`,
    `  Heap delta (optional):      ${report.heapDeltaBytes ?? 'unavailable'} B`,
    `  Position survived reload:   ${report.positionSurvivedReload}`,
    `  CSP violations:             ${report.cspViolations.length}`,
    `  Console errors:             ${report.consoleErrors.length}`,
    `  Page errors:                ${report.pageErrors.length}`,
  ]
  for (const line of lines) console.log(line)
}

export async function runPwaBenchmark(options: CliOptions): Promise<BenchmarkReport> {
  if (!statSync(join(options.dir, 'index.html')).isFile()) {
    throw new Error(`missing index.html in ${options.dir}; build @gbe/pwa first`)
  }
  const { server, url } = await startServer(options.dir)
  let browser: Awaited<ReturnType<typeof chromium.launch>> | null = null
  const consoleErrors: string[] = []
  const pageErrors: string[] = []

  try {
    browser = await chromium.launch({ headless: true })
    const browserVersion = browser.version()
    const context = await browser.newContext({ viewport: { width: 412, height: 915 } })
    const page = await context.newPage()
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text())
    })
    page.on('pageerror', (err) => {
      pageErrors.push(err.message)
    })
    await page.addInitScript(INIT_CSP_AND_LONGTASK_SCRIPT)

    const coldStartBegin = performance.now()
    await page.goto(url, { waitUntil: 'commit' })
    await page.locator('.gbe-card').waitFor({ state: 'visible' })
    const coldStartToDisclosureMs = round2(performance.now() - coldStartBegin)

    await page.getByRole('button', { name: 'Настройки' }).click()
    await page.locator('#gbe-pacing').selectOption('para')
    await page.getByRole('button', { name: 'Закрыть' }).click()
    const openBegin = performance.now()
    await page.locator('.gbe-button-primary').click()
    await page.locator('.gbe-block').first().waitFor({ state: 'visible' })
    const chapterOpenMs = round2(performance.now() - openBegin)

    const blockCount = await page.locator('.gbe-block').count()
    const inputRes = (await page.evaluate(MEASURE_INPUT_PARAGRAPH_SCRIPT)) as InputProbeResult

    await page.getByRole('button', { name: 'Настройки' }).click()
    await page.locator('#gbe-pacing').selectOption('flow')
    await page.getByRole('button', { name: 'Закрыть' }).click()
    const scrollRes = (await page.evaluate(MEASURE_SCROLL_SCRIPT)) as ScrollProbeResult

    await page.getByRole('button', { name: 'Настройки' }).click()
    await page.locator('#gbe-pacing').selectOption('para')
    await page.getByRole('button', { name: 'Закрыть' }).click()
    await page.getByRole('button', { name: 'К началу' }).click()
    await page.locator('.gbe-card').waitFor({ state: 'visible' })
    await page.reload({ waitUntil: 'load' })
    await page.locator('.gbe-card').waitFor({ state: 'visible' })
    const reloadButtonLabel = (await page.locator('.gbe-button-primary').textContent()) ?? ''
    await page.locator('.gbe-button-primary').click()
    await page.locator('.gbe-block').first().waitFor({ state: 'visible' })
    const reloadBlockCount = await page.locator('.gbe-block').count()
    const positionSurvivedReload = reloadButtonLabel.trim() === 'Продолжить' && reloadBlockCount === blockCount

    const cspViolations = (await page.evaluate('globalThis.__gbeCspViolations || []')) as string[]

    const report: BenchmarkReport = {
      timestamp: new Date().toISOString(),
      environment: {
        kind: 'desktop-headless',
        platform: process.platform,
        nodeVersion: process.version,
        browserVersion,
        note: 'Desktop/headless hint only; not a real Android device gate',
      },
      distDir: options.dir,
      coldStartToDisclosureMs,
      chapterOpenMs,
      inputToNextParagraphMs: inputRes.latencyMs,
      inputClicksUsed: inputRes.clicksUsed,
      blockCount,
      longestScrollTaskMs: scrollRes.longestTaskMs,
      longtaskSupported: scrollRes.longtaskSupported,
      longtaskCount: scrollRes.longtaskCount,
      scrollSteps: scrollRes.scrollSteps,
      domNodeCountBeforeScroll: scrollRes.domNodeCountBefore,
      domNodeCountAfterScroll: scrollRes.domNodeCountAfter,
      heapBeforeScrollBytes: scrollRes.heapBeforeBytes,
      heapAfterScrollBytes: scrollRes.heapAfterBytes,
      heapDeltaBytes: scrollRes.heapDeltaBytes,
      positionSurvivedReload,
      cspViolations,
      consoleErrors,
      pageErrors,
      budgetsHint: {
        desktopHintOnly: true,
        coldStartLimitMs: BUDGET_COLD_START_MS,
        chapterOpenLimitMs: BUDGET_CHAPTER_OPEN_MS,
        inputToNextParagraphLimitMs: BUDGET_INPUT_MS,
        longestScrollTaskLimitMs: BUDGET_SCROLL_TASK_MS,
      },
    }

    if (options.jsonOut !== null) {
      mkdirSync(dirname(options.jsonOut), { recursive: true })
      writeFileSync(options.jsonOut, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
    }
    printSummary(report)

    const failures: string[] = []
    if (cspViolations.length > 0) failures.push(`CSP violations: ${cspViolations.join('; ')}`)
    if (consoleErrors.length > 0) failures.push(`console errors: ${consoleErrors.join('; ')}`)
    if (pageErrors.length > 0) failures.push(`page errors: ${pageErrors.join('; ')}`)
    if (blockCount === 0) failures.push('no .gbe-block rendered')
    if (!positionSurvivedReload) failures.push('reading position did not survive reload')
    if (failures.length > 0) throw new Error(failures.join('\n'))

    return report
  } finally {
    if (browser !== null) await browser.close()
    await stopServer(server)
  }
}

const isMain = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  runPwaBenchmark(parseArgs(process.argv.slice(2))).catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : String(err))
    process.exitCode = 1
  })
}
