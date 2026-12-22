import { execFileSync } from 'node:child_process'
import type { Page } from 'playwright'
import { fixtureFragments, scanStorage } from './leakcheck.ts'
import { activateFixture } from './lib/activate-fixture.ts'
import { launchBrowser } from './lib/browser.ts'
import { collectStorage, waitForStorage } from './lib/reader-storage.ts'
import { abs, report } from './lib/repo.ts'
import { startServer, stopServer } from './lib/static-server.ts'

const BOOK = 'packages/compiler/test/book-mechanics'
const OUT = 'pwa-mechanics'
const MAX_STEPS = 80
const POLL_MS = 50
const CARDS = ['Память', 'Свидетель', 'Дешифратор', 'Сводка']
const DAY = '2026-01-15T12:00:00Z'
const NIGHT = '2026-01-15T23:00:00Z'
const AFTER_PAUSE = '2026-01-19T12:00:00Z'
let step = 'building the mechanics edition'

function expect(condition: boolean, message: string): void {
  if (!condition) throw new Error(message)
}

const block = (page: Page, id: string) => page.locator(`.gbe-block[data-block-id="${id}"]`)
const press = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click()

async function shows(page: Page, id: string, text: string): Promise<void> {
  await block(page, id).filter({ hasText: text }).waitFor()
}

async function readToEnd(page: Page): Promise<void> {
  const next = page.locator('.gbe-reading-step button')
  await next.waitFor({ state: 'attached' })
  for (let i = 0; i < MAX_STEPS && await next.isVisible(); i++) {
    await next.click()
    await page.evaluate('new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))')
  }
  expect(!await next.isVisible(), 'The chapter does not end')
}

async function clearOfToolbar(page: Page, id: string): Promise<void> {
  const height = page.viewportSize()?.height ?? 0
  for (let i = 0; i < MAX_STEPS; i++) {
    const [paragraph, bar] = await Promise.all([block(page, id).boundingBox(), page.locator('.gbe-memory').boundingBox()])
    if (paragraph && bar && paragraph.y >= bar.y + bar.height - 1 && paragraph.y < height) return
    await page.waitForTimeout(POLL_MS)
  }
  throw new Error('The paragraph is outside the visible area')
}

async function home(page: Page): Promise<void> {
  await press(page, 'К началу')
  await page.locator('#gbe-book-title').waitFor()
}

async function resume(page: Page): Promise<void> {
  await page.locator('#gbe-read').click()
  await page.locator('.gbe-block').first().waitFor()
}

async function firstChapter(page: Page): Promise<void> {
  step = 'choosing cards'
  await page.locator('#gbe-open-cards').click()
  for (const name of CARDS) await page.locator('.gbe-deck-button', { hasText: name }).first().click()
  await press(page, 'Продолжить')
  await shows(page, 'm003', 'На газете стояла среда.')

  step = 'keeping the current paragraph clear of the toolbar'
  await clearOfToolbar(page, 'm001')

  step = 'opening a glossary note from the keyboard'
  const word = block(page, 'm002').locator('.gbe-word')
  await word.focus()
  await page.keyboard.press('Enter')
  await page.locator('.gbe-definition', { hasText: 'холодный пронизывающий ветер' }).waitFor()
  await page.locator('.gbe-definition-origin', { hasText: 'сибирский говор' }).waitFor()
  await page.keyboard.press('Escape')
  expect(await page.locator('.gbe-definition').count() === 0, 'The glossary note stays open')

  step = 'reading by paragraph'
  await readToEnd(page)

  step = 'answering the interrogation'
  await page.getByLabel('Кто-то потянул за ручку.', { exact: true }).check()
  await page.locator('.gbe-interrogation', { hasText: 'Смотритель посмотрел на ручку.' }).waitFor()

  step = 'opening the knowledge lock'
  const answer = page.locator('.gbe-lock-input')
  await answer.fill('берёза')
  await press(page, 'Открыть фрагмент')
  await page.locator('.gbe-lock-status', { hasText: 'не удалось' }).waitFor()
  await answer.fill('  КУСТ  СИРЕНИ! ')
  await press(page, 'Открыть фрагмент')
  await page.locator('.gbe-lock-content', { hasText: 'вторая связка писем' }).waitFor()

  step = 'highlighting a paragraph'
  await page.locator('.gbe-memory summary').click()
  await press(page, 'Отмечать абзацы')
  await press(page, 'Отметить абзац 1')
  await page.locator('mark.gbe-highlight', { hasText: 'Вера открыла' }).waitFor()

  step = 'copying the chapter'
  await page.evaluate(`(() => {
    const blocks = document.querySelectorAll('.gbe-block')
    const range = document.createRange()
    range.setStartBefore(blocks[0])
    range.setEndAfter(blocks[blocks.length - 1])
    const selection = getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
  })()`)
  await page.keyboard.press('Control+C')
  const copied = await page.evaluate('navigator.clipboard.readText()') as string
  expect(copied.includes('Вера открыла почтовое отделение') && copied.includes('номер телефона'), 'The clipboard lost the text')
  await page.evaluate('getSelection().removeAllRanges()')

  step = 'opening the chapter summary'
  await page.locator('.gbe-end-summary summary').click()
  await page.locator('.gbe-end-summary', { hasText: 'Итог дня' }).waitFor()
  await press(page, 'Свернуть сводку')

  step = 'exchanging traces'
  const traces = page.locator('.gbe-traces')
  await traces.locator('summary').click()
  await press(page, 'Предпросмотр ссылки')
  const link = await page.getByLabel('Ссылка для копирования', { exact: true }).inputValue()
  expect(link.includes('#trace=') && !link.includes('Вера'), 'Unexpected trace link')
  const incoming = page.getByLabel('Ссылка друга', { exact: true })
  await incoming.fill(link.slice(0, -4))
  await press(page, 'Показать следы')
  await traces.locator('[role=status]', { hasText: 'Ссылка повреждена' }).waitFor()
  await incoming.fill(link)
  await press(page, 'Показать следы')
  await block(page, 'm001').locator('.gbe-trace-mark').waitFor()
  await press(page, 'Убрать следы')
}

async function returnVisit(page: Page): Promise<void> {
  step = 'restoring the chapter after a reload'
  await home(page)
  const answered = (values: readonly string[]) => values.includes('interrogation.arrival')
  expect(answered((await waitForStorage(page, storage => answered(storage.indexed))).indexed), 'The answer is not saved')
  await page.reload()
  await resume(page)
  await page.locator('.gbe-lock-content', { hasText: 'вторая связка писем' }).waitFor()
  expect(await page.locator('.gbe-interrogation input').first().isDisabled(), 'The answer can still be changed')

  step = 'showing the changed text with its previous wording'
  await shows(page, 'm003', 'Кажется, это была среда.')
  await block(page, 'm003').locator('.gbe-ghost', { hasText: 'На газете стояла среда.' }).waitFor({ state: 'attached' })
  await page.locator('mark.gbe-highlight', { hasText: 'Вера открыла' }).waitFor({ state: 'attached' })
  const blocks = page.locator('.gbe-block')
  for (let i = 0; i < await blocks.count(); i++) {
    await blocks.nth(i).scrollIntoViewIfNeeded()
    await page.evaluate('new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))')
  }
}

async function secondChapter(page: Page): Promise<void> {
  step = 'applying answers, highlights, copying and the hour'
  await page.clock.setSystemTime(NIGHT)
  await press(page, 'Следующая глава')
  await shows(page, 'k001', 'Её открыла чья-то рука.')
  await shows(page, 'k002', 'Вы вчера ответили.')
  await shows(page, 'k003', 'Отмеченная строка')
  await shows(page, 'k004', 'Рядом лежала полная копия.')
  await shows(page, 'k005', 'Над крыльцом горел фонарь.')
  await shows(page, 'k006', 'На стене висел календарь.')

  step = 'switching the text language without losing the paragraph'
  await page.locator('.gbe-reading-step button').click()
  await page.locator('.gbe-reading-step button').click()
  await page.locator('.is-current[data-block-id="k003"]').waitFor()
  await press(page, 'Настройки')
  await page.locator('#gbe-locale').selectOption('en')
  await press(page, 'Закрыть')
  await shows(page, 'k001', "Someone's hand had opened it.")
  await page.locator('.is-current[data-block-id="k003"]').waitFor()
  await press(page, 'Настройки')
  await page.locator('#gbe-locale').selectOption('ru')
  await press(page, 'Закрыть')
  await shows(page, 'k001', 'Её открыла чья-то рука.')
  await readToEnd(page)
}

async function finale(page: Page): Promise<void> {
  step = 'choosing cards for the new part'
  await press(page, 'Следующая глава')
  await page.getByRole('heading', { name: 'Карты для новой части' }).waitFor()
  await press(page, 'Продолжить чтение')
  await shows(page, 'r002', 'Причиной был гость.')
  await shows(page, 'r003', 'Порядок страниц был новым.')
  await page.locator('.gbe-recap', { hasText: 'Раньше Вера разбирала письма.' }).first().waitFor()
  await press(page, 'Пропустить пересказ')
  await clearOfToolbar(page, 'r002')
  step = 'keeping a skipped recap closed after the settings'
  await press(page, 'Настройки')
  await press(page, 'Закрыть')
  await clearOfToolbar(page, 'r002')
  expect(await page.locator('.gbe-recap:not(.gbe-end-summary)').count() === 0, 'The skipped recap is back')
  await readToEnd(page)

  step = 'showing the portrait'
  await press(page, 'Завершить чтение')
  await page.locator('.gbe-versions', { hasText: /Вы вернулись к письмам: \d+/ }).waitFor()
  await press(page, 'Это неправда')
  await page.locator('.gbe-versions', { hasText: 'Возможно, я неверно понял эти возвращения.' }).waitFor()

  step = 'exchanging a scene version'
  await page.locator('.gbe-exchange > summary').click()
  await press(page, 'Получить код')
  const code = await page.getByLabel('Мой код сцены', { exact: true }).inputValue()
  await page.getByLabel('Код сцены', { exact: true }).fill(code)
  await press(page, 'Показать версию')
  await page.getByRole('region', { name: 'Версия сцены' }).filter({ hasText: 'Причиной был гость.' }).waitFor()
}

async function secondRun(page: Page): Promise<void> {
  step = 'starting a new run'
  await page.locator('summary', { hasText: 'Прочитать заново' }).click()
  await press(page, 'Начать новое прохождение')
  await page.locator('#gbe-book-title').waitFor()
  await page.locator('#gbe-open-cards').click()
  await page.locator('.gbe-deck-button', { hasText: 'Заметки' }).click()
  await press(page, 'Продолжить')
  await shows(page, 'n001', 'На полях журнала стоит вчерашняя дата.')
  await page.locator('.gbe-card-facts[data-block-id="n001"]').waitFor()
  expect(await page.locator('.gbe-interrogation input').first().isEnabled(), 'The new run keeps the old answer')
  await page.locator('.gbe-lock-content').waitFor()
  await press(page, 'Следующая глава')
  await shows(page, 'k001', 'На второй день')
  expect(!(await block(page, 'k001').textContent())?.includes('рука'), 'The new run keeps the old law')
  await press(page, 'Следующая глава')
  await press(page, 'Продолжить чтение')
  await press(page, 'Пропустить пересказ')
  await shows(page, 'r003', 'Этот порядок страниц ей уже знаком.')

  step = 'offering the recap after a long pause'
  await home(page)
  await resume(page)
  expect(await page.locator('.gbe-recap').count() === 0, 'The recap repeats without a pause')
  await home(page)
  await page.clock.setSystemTime(AFTER_PAUSE)
  await resume(page)
  await page.locator('.gbe-recap', { hasText: 'Раньше Вера разбирала письма.' }).waitFor()
  await press(page, 'Пропустить пересказ')

  step = 'clearing the log'
  await press(page, 'Настройки')
  await press(page, 'Отключить и очистить журнал')
  await page.locator('.gbe-live', { hasText: 'Журнал чтения отключён и очищен.' }).waitFor()
  await press(page, 'Закрыть')
  await readToEnd(page)
  await press(page, 'Завершить чтение')
  await page.locator('.gbe-versions', { hasText: 'На этом записи заканчиваются.' }).waitFor()
  expect(await page.locator('.gbe-exchange').count() === 0, 'Scene exchange works without the log')
}

async function scenario(): Promise<void> {
  Object.assign(process.env, { GBE_BOOK_DIR: BOOK, GBE_PWA_OUT: OUT, GBE_LOCK_ITERATIONS: '1000' })
  execFileSync(process.execPath, [abs('tools/pwa-build.ts'), 'build'], { stdio: ['ignore', 'ignore', 'inherit'] })
  const { server, url } = await startServer(abs('dist/' + OUT))
  try {
    step = 'launching Chromium'
    const browser = await launchBrowser()
    try {
      const context = await browser.newContext({ viewport: { width: 412, height: 915 }, timezoneId: 'UTC' })
      await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(url).origin })
      const page = await context.newPage()
      page.setDefaultTimeout(10000)
      let failed = false
      page.on('pageerror', () => { failed = true })
      page.on('console', message => { if (message.type() === 'error') failed = true })
      await page.clock.setSystemTime(DAY)
      step = 'activating the edition'
      await page.goto(url)
      await activateFixture(page)
      await firstChapter(page)
      await returnVisit(page)
      await secondChapter(page)
      await finale(page)
      await secondRun(page)
      step = 'checking stored data and page errors'
      await home(page)
      const leaks = scanStorage(await page.evaluate(collectStorage), fixtureFragments(BOOK + '/parts'))
      expect(!leaks.length && !failed, leaks[0] ?? 'The page reported an error')
    } finally {
      await browser.close()
    }
  } finally {
    await stopServer(server)
  }
}

if (import.meta.main) {
  scenario().then(() => report('mechanics', []), (error: unknown) => {
    const reason = process.env['GBE_DEBUG'] && error instanceof Error ? ': ' + error.message : ''
    report('mechanics', ['Failed while ' + step + reason])
  })
}
