import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium, type Browser, type Page } from 'playwright'
import { checkLargePageControls, openBook, startPart } from './lib/reading.ts'
import { report } from './lib/repo.ts'

const APP = 'org.gbe.reader.fixture'
const serial = process.argv[2] ?? ''
const sdk = process.env['ANDROID_HOME']
const adb = sdk ? join(sdk, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb') : 'adb'
const TIMEOUT = 30000
let step = 'checking the offline emulator and fresh demo installation'

function shell(...args: string[]) {
  return execFileSync(adb, ['-s', serial, ...args], {
    timeout: TIMEOUT, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
}

function device(...args: string[]) {
  return shell('shell', ...args)
}

function expect(condition: boolean) {
  if (!condition) throw new Error(step)
}

async function until(ready: () => boolean | Promise<boolean>) {
  const end = Date.now() + TIMEOUT
  while (!await ready()) {
    if (Date.now() >= end) throw new Error(step)
    await delay(350)
  }
}

async function reader<T>(run: (page: Page) => Promise<T>) {
  device('am', 'start', '-W', '-n', APP + '/.MainActivity')
  const pid = device('pidof', APP)
  expect(/^\d+$/.test(pid))
  const port = shell('forward', 'tcp:0', 'localabstract:webview_devtools_remote_' + pid)
  const endpoint = 'http://127.0.0.1:' + port
  let browser: Browser | undefined
  try {
    await until(async () => {
      try {
        const response = await fetch(endpoint + '/json/list', { signal: AbortSignal.timeout(2000) })
        const targets: unknown = await response.json()
        return Array.isArray(targets) && targets.some(target => target.url === 'https://localhost/')
      } catch {
        return false
      }
    })
    browser = await chromium.connectOverCDP(endpoint, { noDefaults: true, timeout: TIMEOUT })
    const page = browser.contexts()[0]?.pages()[0]
    if (!page) throw new Error(step)
    page.setDefaultTimeout(TIMEOUT)
    await page.locator('#gbe-book-title').waitFor()
    expect(page.url() === 'https://localhost/')
    return await run(page)
  } finally {
    await browser?.close().catch(() => undefined)
    shell('forward', '--remove', 'tcp:' + port)
  }
}

const click = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: true }).click()
const visibleBlocks = (page: Page) => page.locator('.gbe-block:visible').evaluateAll(
  blocks => blocks.map(block => block.getAttribute('data-block-id')),
)

async function firstVisit(page: Page) {
  step = 'opening the first part and marking a paragraph'
  expect(await page.locator('#gbe-read').innerText() === 'Читать')
  await openBook(page)
  await page.locator('.gbe-memory summary').click()
  await click(page, 'Отмечать абзацы')
  await click(page, 'Отметить абзац 1')
  await page.locator('mark.gbe-highlight').first().waitFor()
  await click(page, 'Настройки')
  await page.locator('#gbe-theme').selectOption('sepia')
  device('input', 'keyevent', 'BACK')
  const count = page.locator('.gbe-page-count')
  await count.waitFor()
  for (let i = 0; i < 80 && !(await count.innerText()).startsWith('3 '); i++) await page.keyboard.press('ArrowRight')
  expect((await count.innerText()).startsWith('3 '))
  await delay(500)
  const anchor = (await visibleBlocks(page))[0]
  if (!anchor) throw new Error(step)

  step = 'reading the original screen orientation'
  const original = device('wm', 'user-rotation')
  expect(/^(free|lock [0-3])$/.test(original))
  try {
    for (const rotation of ['1', '0']) {
      step = 'waiting for rotation ' + rotation
      device('wm', 'user-rotation', 'lock', rotation)
      await until(async () => await page.evaluate('innerWidth > innerHeight') === (rotation === '1'))
      step = 'keeping the paragraph after rotation ' + rotation
      await delay(1200)
      await until(async () => (await visibleBlocks(page)).includes(anchor))
    }
  } finally {
    device('wm', 'user-rotation', ...original.split(' '))
  }
  step = 'putting the emulator to sleep'
  try {
    device('input', 'keyevent', 'KEYCODE_SLEEP')
    await until(() => device('dumpsys', 'power').includes('mWakefulness=Asleep'))
  } finally {
    device('input', 'keyevent', 'KEYCODE_WAKEUP')
    device('wm', 'dismiss-keyguard')
  }
  step = 'resuming after screen sleep'
  await until(async () => await page.evaluate('document.hidden') === false)
  expect((await visibleBlocks(page)).includes(anchor))
  return anchor
}

async function secondVisit(page: Page, anchor: string) {
  step = 'restoring position, settings and highlights after process death'
  await click(page, 'Продолжить')
  await page.locator('.gbe-page-count').waitFor()
  await delay(800)
  expect((await visibleBlocks(page)).includes(anchor))
  await page.locator('.gbe-memory summary', { hasText: '(1)' }).waitFor()
  step = 'checking page controls at 150% font scale'
  await checkLargePageControls(page)
  await click(page, 'Настройки')
  expect(await page.locator('#gbe-theme').inputValue() === 'sepia')

  step = 'dismissing the native chooser and removing the temporary export'
  const cached = () => device('run-as', APP, 'ls', 'cache').includes('gbe-save-')
  expect(!cached())
  await click(page, 'Экспорт сейва')
  await until(() => /mCurrentFocus=.*(ChooserActivity|IntentResolver)/i.test(device('dumpsys', 'window')))
  expect(cached())
  device('input', 'keyevent', 'BACK')
  await page.getByText('Экспорт отменён.', { exact: true }).waitFor()
  expect(!cached())

  step = 'reading linearly through the question, part boundary and portrait'
  await click(page, /Режим скринридера/)
  await click(page, 'Закрыть')
  const question = page.getByRole('radio').first()
  await question.waitFor()
  expect(await page.locator('.gbe-page-count').count() === 0)
  expect(await page.locator('[aria-live="polite"]').count() > 0)
  await question.check()
  expect(await question.isChecked())
  await click(page, 'Следующая глава')
  await page.getByRole('heading', { name: 'Карты перед частью 2' }).waitFor()
  await startPart(page)
  await click(page, 'Пропустить пересказ')
  await click(page, 'Завершить чтение')
  await page.getByRole('heading', { name: 'Портрет', exact: true }).waitFor()
}

async function scenario() {
  expect(/^emulator-\d+$/.test(serial) && device('getprop', 'ro.kernel.qemu') === '1')
  expect(device('dumpsys', 'connectivity').includes('Active default network: none'))
  expect(device('dumpsys', 'package', APP).split('\n').some(line =>
    line.includes('pkgFlags=[') && line.includes('DEBUGGABLE') && !line.includes('ALLOW_BACKUP')))
  step = 'checking that the demo has no existing saves'
  const saves = device('run-as', APP, 'find', '.', '-name', 'gbe-saves')
  if (saves) {
    expect(saves === './files/gbe-saves' && device('run-as', APP, 'ls', '-A', 'files/gbe-saves') === '')
  }
  step = 'connecting to the debug WebView'
  const anchor = await reader(firstVisit)
  step = 'trimming the background process and restarting the app'
  device('input', 'keyevent', 'HOME')
  await until(() => {
    const focus = device('dumpsys', 'window').split('\n').find(line => line.includes('mCurrentFocus='))
    if (!focus || focus.includes(APP) || focus.includes('=null')) return false
    try {
      device('am', 'send-trim-memory', APP, 'COMPLETE')
      return true
    } catch {
      return false
    }
  })
  device('am', 'force-stop', APP)
  step = 'reconnecting after process death'
  await reader(page => secondVisit(page, anchor))
}

scenario().then(() => report('android', []), (error: unknown) => {
  if (process.env['GBE_DEBUG'] === '1' && error instanceof Error) console.error(error.message.split('\n')[0])
  report('android', ['Failed while ' + step + (error instanceof Error ? ' (' + error.name + ')' : '')])
})
