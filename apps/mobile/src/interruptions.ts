import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import type { NativeAudioEvents } from './device.ts'

interface SessionState {
  interrupted: boolean
  requiresGesture: boolean
}

interface SessionPlugin {
  setPlaybackActive(options: { active: boolean }): Promise<SessionState>
  addListener(name: 'audioState', handler: (state: SessionState) => void): Promise<PluginListenerHandle>
}

const bridge = registerPlugin<SessionPlugin>('GbeAudioSession')
let wanted = false
let update: (() => void) | null = null

export function setMobilePlaybackActive(active: boolean): void {
  if (active === wanted) return
  wanted = active
  update?.()
}

export const nativeAudioEvents: NativeAudioEvents = {
  async subscribe(events) {
    if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable('GbeAudioSession')) {
      return { remove: async () => undefined }
    }
    let disposed = false
    let needsGesture = false
    let applied = false
    let revision = 0

    function receive(state: SessionState) {
      if (disposed || !applied) return
      needsGesture = state.requiresGesture
      if (needsGesture) events.routeLost()
      events.interruption(state.interrupted)
    }

    const listener = await bridge.addListener('audioState', state => {
      revision++
      receive(state)
    })

    function synchronize(force = false) {
      const active = wanted && !document.hidden
      if (disposed || (!force && applied === active)) return
      applied = active
      const request = ++revision
      if (!active) {
        needsGesture = false
        events.interruption(false)
      } else {
        events.interruption(true)
      }
      void bridge.setPlaybackActive({ active }).then(state => {
        if (revision === request) receive(state)
      }).catch(() => {
        if (revision === request) receive({ interrupted: true, requiresGesture: true })
      })
    }

    const onVisibility = () => synchronize()
    function onGesture(event: Event) {
      if (event.isTrusted && needsGesture && applied) {
        needsGesture = false
        synchronize(true)
      }
    }

    update = onVisibility
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pointerdown', onGesture, true)
    window.addEventListener('keydown', onGesture, true)
    synchronize()
    return {
      async remove() {
        if (disposed) return
        disposed = true
        document.removeEventListener('visibilitychange', onVisibility)
        window.removeEventListener('pointerdown', onGesture, true)
        window.removeEventListener('keydown', onGesture, true)
        if (update === onVisibility) {
          update = null
          wanted = false
          await bridge.setPlaybackActive({ active: false }).catch(() => undefined)
        }
        await listener.remove()
      },
    }
  },
}
