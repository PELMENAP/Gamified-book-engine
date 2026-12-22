import { readFileSync } from 'node:fs'
import type { Page } from 'playwright'
import { pwaSalesPath } from './pwa-fixture.ts'

export async function activateFixture(page: Page): Promise<void> {
  const code = readFileSync(pwaSalesPath(), 'utf8').trim()
  if (!code || /[\r\n]/.test(code)) throw new Error('Expected a single PWA test code')
  try {
    await page.getByLabel('Код активации', { exact: true }).fill(code)
    await page.getByRole('button', { name: 'Активировать', exact: true }).click()
    await page.locator('#gbe-book-title').waitFor()
  } catch {
    throw new Error('PWA fixture activation failed')
  }
}
