import type { HapticsPort } from './ports.ts'

export interface WebHapticsOptions {
  vibrate?: ((pattern: number | readonly number[]) => boolean) | null
  prefersReducedMotion?: () => boolean
}

function defaultReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function defaultVibrate(pattern: number | readonly number[]): boolean {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return false
  const arg = typeof pattern === 'number' ? pattern : pattern.slice()
  return navigator.vibrate(arg)
}

function hasNativeVibrate(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function'
}

export function createWebHaptics(options: WebHapticsOptions = {}): HapticsPort {
  const reducedMotion = options.prefersReducedMotion ?? defaultReducedMotion
  const customVibrate = options.vibrate
  const isSupported = (): boolean => {
    if (customVibrate !== undefined) return customVibrate !== null
    return hasNativeVibrate()
  }

  const pulse = async (patternMs: number | readonly number[]): Promise<void> => {
    if (reducedMotion() || !isSupported()) return
    try {
      if (customVibrate !== undefined) {
        if (customVibrate !== null) customVibrate(patternMs)
      } else {
        defaultVibrate(patternMs)
      }
    } catch {
      return
    }
  }

  return { pulse, isSupported }
}
