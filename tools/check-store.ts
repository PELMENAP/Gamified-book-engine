import { execFileSync } from 'node:child_process'
import type { Page } from 'playwright'
import { INIT_CSP_SCRIPT, inspectScreen } from './check-a11y.ts'
import { fixtureFragments, scanDirectory, scanStorage } from './leakcheck.ts'
import { launchBrowser } from './lib/browser.ts'
import { checkLargePageControls, openBook, startPart } from './lib/reading.ts'
import { collectStorage, waitForStorage } from './lib/reader-storage.ts'
import { abs, report } from './lib/repo.ts'
import { startServer, stopServer } from './lib/static-server.ts'

const BOOK = 'post-office'
const SHORT_BOOK = 'first-page'
const DEMO = 'line-of-life'
const MAX_DEMO_STEPS = 5000
const SPIN_EVENTS = 40
const SPIN_INTERVAL_MS = 12
const WHEEL_REST_MS = 700
const SETTLE_MS = 600
const MAX_TURNS = 200
let step = 'building the store'

function expect(condition: boolean, message: string): void {
  if (!condition) throw new Error(message)
}

const press = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: true }).click()
const visit = (page: Page, name: string) => page.getByRole('link', { name, exact: true }).click()
const notice = (page: Page, text: string) => page.locator('.gbs-notice', { hasText: text }).waitFor()

async function balance(page: Page): Promise<number> {
  return Number((await page.locator('.gbs-purse').textContent() ?? '').replace(/\D/g, ''))
}

async function inspect(page: Page, screen: string): Promise<void> {
  const { axeViolations, smallTargets } = await inspectScreen(page, screen)
  expect(axeViolations.length === 0, `${screen}: ${axeViolations.join('; ')}`)
  expect(smallTargets.length === 0, `${screen}, small targets: ${smallTargets.join('; ')}`)
}

async function buy(page: Page): Promise<void> {
  await press(page, /^Купить за/)
  await page.locator('dialog .gbe-button-primary').click()
}

async function shopping(page: Page, url: string): Promise<void> {
  step = 'opening the storefront'
  await page.locator('.gbs-lead').waitFor()
  expect(await balance(page) === 500, 'Unexpected opening balance')
  await inspect(page, 'storefront')

  step = 'keeping an unpaid book closed'
  await page.goto(`${url}?read=${BOOK}`)
  await page.locator('.gbs-book').waitFor()
  expect(new URL(page.url()).searchParams.get('book') === BOOK, 'An unpaid book opens the reader')
  await inspect(page, 'book')

  step = 'refusing a purchase without a connection'
  await page.context().setOffline(true)
  await buy(page)
  await notice(page, 'Деньги не списаны')
  expect(await balance(page) === 500, 'A failed purchase takes money')
  await page.context().setOffline(false)

  step = 'buying and returning a book'
  await press(page, /^Купить за/)
  await page.locator('dialog').waitFor()
  await inspect(page, 'purchase')
  await page.locator('dialog .gbe-button-primary').click()
  await notice(page, 'Книга на вашей полке')
  expect(await balance(page) === 260, 'The price is not taken')
  await press(page, 'Вернуть книгу')
  await notice(page, 'Книга возвращена')
  expect(await balance(page) === 500, 'The price is not returned')

  step = 'collecting a series'
  await visit(page, 'Витрина')
  await press(page, /^Купить серию за/)
  await page.locator('dialog .gbe-button-primary').click()
  await notice(page, 'Книги на вашей полке')
  expect(await balance(page) === 194, 'The series discount is wrong')
  await page.locator('.gbs-series', { hasText: 'Серия собрана' }).waitFor()

  step = 'keeping the account after a reload'
  await visit(page, 'Полка')
  await page.reload()
  await page.locator('.gbs-shelf').waitFor()
  expect(await page.locator('.gbs-shelf-item').count() === 2, 'The shelf is lost')
  await inspect(page, 'shelf')

  step = 'editing the profile'
  await visit(page, 'Профиль')
  await page.locator('#gbs-name').fill('  Мира   Лис ')
  await press(page, 'Сохранить')
  await page.locator('.gbs-plate', { hasText: 'Мира Лис' }).waitFor()
  await press(page, /^Пополнить на/)
  await notice(page, 'Счёт пополнен')
  expect(await balance(page) === 494, 'The top-up is wrong')
  await inspect(page, 'profile')
}

const place = async (page: Page) => [
  await page.locator('.gbe-page-count').textContent(), await page.locator('.gbe-block.is-revealed').count(),
] as const

async function reading(page: Page, url: string): Promise<void> {
  step = 'requiring a full hand before the part'
  await page.goto(`${url}?read=${BOOK}`)
  await page.locator('#gbe-read').click()
  const start = page.getByRole('button', { name: 'Начать часть', exact: true })
  await start.waitFor()
  for (let i = 0; i < 3; i++) await page.locator('.gbe-deck-button:not(.is-selected)').first().click()
  expect(await start.isDisabled(), 'The part starts without a full hand')
  await page.keyboard.press('Escape')
  await page.locator('#gbe-read').click()
  expect(await page.locator('.gbe-block').count() === 0, 'The cards can be skipped')
  await startPart(page)

  step = 'turning at most one step for one spin of the wheel'
  await page.locator('.gbe-page-count').waitFor()
  await page.mouse.move(200, 400)
  const [, before] = await place(page)
  for (let i = 0; i < SPIN_EVENTS; i++) {
    await page.mouse.wheel(0, 400)
    await page.waitForTimeout(SPIN_INTERVAL_MS)
  }
  const [pageAfterSpin, spun] = await place(page)
  expect(spun <= before + 1 && pageAfterSpin?.startsWith('1 ') === true, 'One spin of the wheel skips text')
  for (let i = 0; i < 3; i++) {
    await page.waitForTimeout(WHEEL_REST_MS)
    await page.mouse.wheel(0, 100)
  }
  await page.waitForTimeout(100)
  const [, stepped] = await place(page)
  expect(stepped >= spun + 2, 'Separate movements of the wheel do not turn the text')

  step = 'returning to the same page'
  for (let i = 0; i < MAX_TURNS && !(await place(page))[0]?.startsWith('3 '); i++) await page.keyboard.press('ArrowRight')
  const visible = () => page.locator('.gbe-block:visible').first().getAttribute('data-block-id')
  const left = await visible()
  await page.locator('.gbe-reader-bar').getByRole('button', { name: 'К началу' }).click()
  const saved = await waitForStorage(page, storage => storage.indexed.includes(left ?? ''))
  expect(saved.indexed.includes(left ?? ''), 'The page is not saved')
  await page.reload()
  await page.locator('#gbe-read').click()
  await page.locator('.gbe-page-count').waitFor()
  await page.waitForTimeout(SETTLE_MS)
  const shown = await page.locator('.gbe-block:visible').evaluateAll(blocks => blocks.map(block => block.getAttribute('data-block-id')))
  expect(shown.includes(left), `The reader opens another page: ${left} is not in ${shown.join(', ')}`)
  await inspect(page, 'pages')

  step = 'closing the book'
  await page.locator('.gbe-reader-bar').getByRole('button', { name: 'На полку' }).click()
  await page.locator('.gbs-shelf-item', { hasText: /Открывали \d/ }).waitFor()
  await page.goto(`${url}?book=${BOOK}`)
  await page.getByRole('link', { name: 'Продолжить', exact: true }).waitFor()
  expect(await page.getByRole('button', { name: 'Вернуть книгу' }).count() === 0, 'An opened book can be returned')

  step = 'opening a downloaded book offline'
  await page.context().setOffline(true)
  await page.goto(`${url}?read=${BOOK}`)
  await page.locator('#gbe-read').click()
  await page.locator('.gbe-block').first().waitFor({ state: 'attached' })
  await page.context().setOffline(false)
}

async function startingOver(page: Page, url: string): Promise<void> {
  step = 'starting the account again'
  await page.goto(`${url}?view=profile`)
  await page.locator('.gbs-reading', { hasText: 'Открыто' }).waitFor()
  await press(page, 'Начать заново')
  await press(page, 'Очистить полку')
  await notice(page, 'счёт начат заново')
  expect(await balance(page) === 500, 'The account is not reset')
  await page.goto(`${url}?read=${SHORT_BOOK}`)
  await page.locator('.gbs-book').waitFor()
  expect((await page.evaluate(collectStorage)).saves > 0, 'The reading place is lost')
}

async function finishPages(page: Page): Promise<void> {
  const forward = page.locator('.gbe-page-next')
  await page.locator('.gbe-page-count').waitFor()
  for (let i = 0; i < MAX_DEMO_STEPS; i++) {
    if (await forward.isHidden() || await forward.textContent() !== 'Дальше') return
    await page.keyboard.press('ArrowRight')
  }
  throw new Error('The demo chapter does not end')
}

async function demo(page: Page, url: string): Promise<void> {
  step = 'opening the demo on the reset shelf'
  await page.goto(`${url}?book=${DEMO}`)
  await buy(page)
  await notice(page, 'Книга на вашей полке')
  await page.goto(`${url}?read=${DEMO}`)
  await openBook(page)

  step = 'turning the last page of the first part'
  await finishPages(page)
  const next = page.getByRole('button', { name: 'Следующая глава', exact: true })
  expect(await next.count() === 1, 'Expected exactly one next chapter button')
  await next.click()
  await page.getByRole('heading', { name: 'Карты перед частью 2' }).waitFor()
  await startPart(page)

  step = 'finishing the demo and starting a second run'
  await press(page, 'Пропустить пересказ')
  await finishPages(page)
  expect(await next.count() === 0, 'Unexpected next chapter at the end of the demo')
  expect(await page.getByRole('button', { name: 'Предыдущая глава' }).count() === 1, 'Missing previous chapter')
  await press(page, 'Завершить чтение')
  await page.getByRole('heading', { name: 'Портрет', exact: true }).waitFor()
  await page.locator('summary', { hasText: 'Прочитать заново' }).click()
  await press(page, 'Начать новое прохождение')
  await openBook(page)
  await page.locator('.gbe-page-count', { hasText: /^1 из / }).waitFor()
  step = 'checking large page controls on a narrow phone'
  await page.setViewportSize({ width: 320, height: 584 })
  await checkLargePageControls(page)
}

async function scenario(): Promise<void> {
  execFileSync(process.execPath, [abs('tools/store-build.ts'), 'build'], { stdio: ['ignore', 'ignore', 'inherit'] })
  const fragments = [
    ...fixtureFragments('packages/compiler/test/book-mechanics/parts'), ...fixtureFragments(), ...fixtureFragments('book/demo'),
  ]
  const { errors } = scanDirectory(abs('dist/store'), fragments, false)
  expect(errors.length === 0, errors[0] ?? '')
  const { server, url } = await startServer(abs('dist/store'))
  try {
    step = 'launching Chromium'
    const browser = await launchBrowser()
    try {
      const page = await (await browser.newContext({ viewport: { width: 412, height: 915 } })).newPage()
      page.setDefaultTimeout(10000)
      const failures: string[] = []
      page.on('pageerror', error => failures.push(error.message))
      await page.addInitScript(INIT_CSP_SCRIPT)
      await page.goto(url)
      await page.evaluate(`new Promise(done => {
        const { serviceWorker } = navigator
        if (serviceWorker.controller) done()
        else serviceWorker.addEventListener('controllerchange', () => done(), { once: true })
      })`)
      await shopping(page, url)
      await reading(page, url)
      step = 'checking stored data'
      const leaks = scanStorage(await page.evaluate(collectStorage), fragments)
      expect(leaks.length === 0, leaks[0] ?? '')
      const blocked = await page.evaluate('globalThis.__gbeCspViolations') as string[]
      await startingOver(page, url)
      await demo(page, url)
      const demoLeaks = scanStorage(await page.evaluate(collectStorage), fragments)
      expect(demoLeaks.length === 0, demoLeaks[0] ?? '')
      blocked.push(...await page.evaluate('globalThis.__gbeCspViolations') as string[])
      expect(failures.length === 0 && blocked.length === 0, [...failures, ...blocked].join('; '))
    } finally {
      await browser.close()
    }
  } finally {
    await stopServer(server)
  }
}

if (import.meta.main) {
  scenario().then(() => report('store', []), (error: unknown) => {
    report('store', [`Failed while ${step}: ${error instanceof Error ? error.message : String(error)}`])
  })
}
