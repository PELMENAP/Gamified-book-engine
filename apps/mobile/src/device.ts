import { App } from '@capacitor/app'
import { Capacitor, type PluginListenerHandle } from '@capacitor/core'
import { Haptics } from '@capacitor/haptics'
import type { AudioSessionHandler, AudioSessionPort, HapticsPort } from '@gbe/platform'

const maxPatternLength = 15
const maxPulseMs = 500
const maxPatternMs = 3000

export function createMobileHaptics(): HapticsPort {
  let generation = 0
  const isSupported = () => Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('Haptics')
  return {
    isSupported,
    async pulse(patternMs) {
      const current = ++generation
      if (!isSupported()) return
      const pattern = typeof patternMs === 'number' ? [patternMs] : patternMs
      let remaining = maxPatternMs
      for (let i = 0; i < Math.min(pattern.length, maxPatternLength) && remaining > 0; i++) {
        if (generation !== current || document.hidden || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
        const value = pattern[i]
        if (value === undefined || !Number.isFinite(value) || value < 0) return
        const duration = Math.min(remaining, Math.round(value), i % 2 === 0 ? maxPulseMs : maxPatternMs)
        if (!duration) continue
        remaining -= duration
        if (i % 2 === 0) {
          try {
            await Haptics.vibrate({ duration })
          } catch {
            return
          }
        }
        if (i + 1 < pattern.length) await new Promise<void>(resolve => window.setTimeout(resolve, duration))
      }
    },
  }
}

export interface NativeAudioEvents {
  subscribe(events: {
    interruption: (active: boolean) => void
    routeLost: () => void
  }): Promise<PluginListenerHandle>
}

interface BrowserAudioSession extends EventTarget {
  readonly state: string
}

export function createMobileAudioSession(native?: NativeAudioEvents): AudioSessionPort {
  const interrupts = new Set<AudioSessionHandler>()
  const resumes = new Set<AudioSessionHandler>()
  const listeners: PluginListenerHandle[] = []
  const media = navigator.mediaDevices
  const session = (navigator as Navigator & { audioSession?: BrowserAudioSession }).audioSession
  let disposed = false
  let inactive = false
  let pageHidden = false
  let focusLost = false
  let routeLost = false
  let interrupted = false
  let activityRevision = 0

  function update(): void {
    if (disposed) return
    const next = inactive || document.hidden || pageHidden || focusLost || routeLost || session?.state === 'interrupted'
    if (interrupted === next) return
    interrupted = next
    for (const handler of next ? interrupts : resumes) handler()
  }

  function onHide(): void {
    pageHidden = true
    update()
  }

  function onShow(): void {
    pageHidden = false
    update()
  }

  function onRouteLost(): void {
    routeLost = true
    update()
  }

  function allowRoute(event: Event): void {
    if (!routeLost || !event.isTrusted || document.hidden || pageHidden || inactive) return
    routeLost = false
    update()
  }

  function onInterruption(active: boolean): void {
    focusLost = active
    update()
  }

  function remove(handle: PluginListenerHandle): void {
    void handle.remove().catch(() => undefined)
  }

  function register(promise: Promise<PluginListenerHandle>): void {
    void promise.then(handle => {
      if (disposed) remove(handle)
      else listeners.push(handle)
    }).catch(() => undefined)
  }

  document.addEventListener('visibilitychange', update)
  window.addEventListener('pagehide', onHide)
  window.addEventListener('pageshow', onShow)
  window.addEventListener('pointerdown', allowRoute, true)
  window.addEventListener('keydown', allowRoute, true)
  media?.addEventListener('devicechange', onRouteLost)
  session?.addEventListener('statechange', update)
  if (Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('App')) {
    register(App.addListener('appStateChange', state => {
      activityRevision++
      inactive = !state.isActive
      update()
    }))
    void App.getState().then(state => {
      if (disposed || activityRevision) return
      inactive = !state.isActive
      update()
    }).catch(() => undefined)
  }
  if (native) register(native.subscribe({ interruption: onInterruption, routeLost: onRouteLost }))
  update()

  return {
    onInterrupt(handler) {
      if (!disposed) {
        interrupts.add(handler)
        if (interrupted) handler()
      }
      return () => interrupts.delete(handler)
    },
    onResume(handler) {
      if (!disposed) resumes.add(handler)
      return () => resumes.delete(handler)
    },
    dispose() {
      if (disposed) return
      disposed = true
      document.removeEventListener('visibilitychange', update)
      window.removeEventListener('pagehide', onHide)
      window.removeEventListener('pageshow', onShow)
      window.removeEventListener('pointerdown', allowRoute, true)
      window.removeEventListener('keydown', allowRoute, true)
      media?.removeEventListener('devicechange', onRouteLost)
      session?.removeEventListener('statechange', update)
      for (const listener of listeners) remove(listener)
      listeners.length = 0
      interrupts.clear()
      resumes.clear()
    },
  }
}
