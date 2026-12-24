import type { Page } from 'playwright'

const START = 'Начать часть'

export async function startPart(page: Page, names: readonly string[] = []): Promise<void> {
  const start = page.getByRole('button', { name: START, exact: true })
  const cards = page.locator('.gbe-deck-button')
  await start.waitFor()
  if (names.length > 0) {
    const taken = page.locator('.gbe-hand-slot button')
    while (await taken.count() > 0) await taken.first().click()
    for (const name of names) await cards.filter({ hasText: name }).first().click()
  }
  for (let i = 0; i < await cards.count() && await start.isDisabled(); i++) {
    if (await cards.nth(i).getAttribute('aria-pressed') !== 'true') await cards.nth(i).click()
  }
  await start.click()
}

export async function openBook(page: Page, names: readonly string[] = []): Promise<void> {
  await page.locator('#gbe-read').click()
  await startPart(page, names)
  await page.locator('.gbe-block').first().waitFor()
}

export async function chooseLayout(page: Page, layout: 'pages' | 'scroll'): Promise<void> {
  await page.getByRole('button', { name: 'Настройки', exact: true }).click()
  await page.locator('#gbe-layout').selectOption(layout)
  await page.getByRole('button', { name: 'Закрыть', exact: true }).click()
}

export async function checkLargePageControls(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Настройки', exact: true }).click()
  await page.locator('#gbe-font-scale').selectOption({ label: '150%' })
  await page.getByRole('button', { name: 'Закрыть', exact: true }).click()
  await page.locator('.gbe-scale-150 .gbe-page-next').waitFor()
  const fits = await page.locator('.gbe-pages').evaluate(bar => {
    const controls = Array.from(bar.children)
    const boxes = controls.map(control => control.getBoundingClientRect())
    return boxes.length === 3 && boxes.every((box, i) =>
      box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight &&
      (i === 1 || (box.width >= 44 && box.height >= 44)) &&
      boxes.every((other, j) => i === j || box.right <= other.left || other.right <= box.left ||
        box.bottom <= other.top || other.bottom <= box.top))
  })
  if (!fits) throw new Error('Page controls overlap or fall outside the viewport at 150%')
}
