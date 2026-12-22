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
