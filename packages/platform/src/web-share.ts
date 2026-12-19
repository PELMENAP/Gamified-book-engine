import type { ShareOutcome, SharePayload, SharePort } from './ports.ts'

export interface ShareNavigatorLike {
  share?: (data: ShareData) => Promise<void>
  canShare?: (data?: ShareData) => boolean
  clipboard?: {
    writeText?: (text: string) => Promise<void>
  }
}

export interface WebShareOptions {
  navigator?: ShareNavigatorLike
}

function isAbortError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'name' in error && (error as { name?: unknown }).name === 'AbortError'
}

export function createWebShare(options: WebShareOptions = {}): SharePort {
  const getNavigator = (): ShareNavigatorLike | undefined => {
    if (options.navigator !== undefined) return options.navigator
    if (typeof navigator !== 'undefined') return navigator as ShareNavigatorLike
    return undefined
  }

  return {
    canShare(): boolean {
      const nav = getNavigator()
      return typeof nav?.share === 'function'
    },

    async shareText(payload: SharePayload): Promise<ShareOutcome> {
      const nav = getNavigator()
      if (typeof nav?.share !== 'function') return 'unavailable'
      const data: ShareData = { text: payload.text }
      if (payload.title !== undefined) data.title = payload.title
      if (payload.url !== undefined) data.url = payload.url
      if (typeof nav.canShare === 'function' && !nav.canShare(data)) return 'unavailable'
      try {
        await nav.share(data)
        return 'shared'
      } catch (error) {
        return isAbortError(error) ? 'cancelled' : 'unavailable'
      }
    },

    async copyText(text: string): Promise<boolean> {
      const clipboard = getNavigator()?.clipboard
      const writeText = clipboard?.writeText
      if (clipboard === undefined || typeof writeText !== 'function') return false
      try {
        await writeText.call(clipboard, text)
        return true
      } catch {
        return false
      }
    },
  }
}
