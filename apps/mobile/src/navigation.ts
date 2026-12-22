import { App } from '@capacitor/app'
import { Capacitor } from '@capacitor/core'

let releaseCurrent: (() => void) | null = null

export function subscribeMobileBack(handle: () => boolean): () => void {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android' ||
      !Capacitor.isPluginAvailable('App')) return () => undefined

  releaseCurrent?.()
  let busy = false
  function dispose() {
    if (releaseCurrent !== dispose) return
    releaseCurrent = null
    void registration.then(listener => listener.remove()).catch(() => undefined)
  }

  releaseCurrent = dispose
  const registration = App.addListener('backButton', async ({ canGoBack }) => {
    if (releaseCurrent !== dispose || busy) return
    busy = true
    try {
      if (handle() || releaseCurrent !== dispose) return
      if (canGoBack) {
        try {
          globalThis.history.back()
          return
        } catch {
          if (releaseCurrent !== dispose) return
        }
      }
      await App.minimizeApp().catch(() => undefined)
    } finally {
      busy = false
    }
  })
  void registration.catch(() => {
    if (releaseCurrent === dispose) releaseCurrent = null
  })
  return dispose
}
