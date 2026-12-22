import { chromium, type Browser } from 'playwright'

export function launchBrowser(): Promise<Browser> {
  const executablePath = process.env['GBE_CHROMIUM']
  return chromium.launch(executablePath ? { executablePath } : {})
}
