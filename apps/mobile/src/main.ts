import { Capacitor } from '@capacitor/core'
import { App } from '@capacitor/app'
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem'
import { Share } from '@capacitor/share'
import type { SaveFile } from '@gbe/format'
import { buildSaveExport, createBundledLibrary, type AudioAsset, type WebTrust } from '@gbe/platform'
import { mountReaderApp } from '@gbe/pwa/reader'
import '@gbe/pwa/styles.css'
import './safe-area.css'
import { createMobileAudioSession, createMobileHaptics } from './device.ts'
import { mountAudioDownloads } from './downloads.ts'
import { nativeAudioEvents, setMobilePlaybackActive } from './interruptions.ts'
import { createPaidAccess } from './license.ts'
import { createMobileStorage } from './storage.ts'
import { subscribeMobileBack } from './navigation.ts'

declare const __GBE_NATIVE__: { channel: 'ios' | 'android'; trust: WebTrust; product?: string; assets: (AudioAsset & { track: string })[] }
declare const __GBE_PREVIEW__: readonly [string, string] | null
declare const __GBE_PART_A__: string
declare const __GBE_PART_B__: string

async function exportSave(save: SaveFile, now: number): Promise<void> {
  const { content } = buildSaveExport(save, now)
  const path = 'gbe-save-' + crypto.randomUUID() + '.json'
  const directory = Directory.Cache
  const { uri } = await Filesystem.writeFile({ path, data: content, directory, encoding: Encoding.UTF8 })
  try {
    await Share.share({ title: 'Сохранение книги', files: [uri], dialogTitle: 'Сохранить копию' })
  } finally {
    await Filesystem.deleteFile({ path, directory }).catch(() => undefined)
  }
}

async function start(root: HTMLElement) {
  const { channel, trust, assets, product } = __GBE_NATIVE__
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== channel) {
    root.replaceChildren(document.createTextNode('Эта сборка предназначена для мобильного приложения.'))
    return
  }
  const downloads = document.getElementById('downloads')
  const audio = downloads && assets.length ? mountAudioDownloads(downloads, assets) : null
  const parts = [__GBE_PART_A__, __GBE_PART_B__] as const
  const services = () => {
    return {
      storage: createMobileStorage(),
      onBack: subscribeMobileBack,
      audioSession: createMobileAudioSession(nativeAudioEvents),
      setPlaybackActive: setMobilePlaybackActive,
      onActivityChange(listener: (active: boolean) => void) {
        let disposed = false
        const handle = App.addListener('appStateChange', state => {
          if (!disposed) listener(state.isActive)
        }).catch(() => null)
        return () => {
          disposed = true
          void handle.then(subscription => subscription?.remove()).catch(() => undefined)
        }
      },
      onTrackChange(listener: (track: string, available: boolean) => void) {
        if (!audio) return () => undefined
        return audio.onChange((asset, available) => {
          for (const item of assets) if (item.sha256 === asset.sha256) listener(item.track, available)
        })
      },
      async fetchAudio(track: string) {
        const asset = assets.find(item => item.track === track)
        const local = asset && audio ? await audio.read(asset) : null
        if (!local) throw new Error('Optional audio not installed')
        return local.slice().buffer
      },
      haptics: createMobileHaptics(),
      runtimeLabel: 'capacitor-' + channel,
      exportSave,
    }
  }
  if (product && __GBE_PREVIEW__) {
    const { mountStoreReader } = await import('./store.ts')
    await mountStoreReader(root, { channel, trust, product, parts, previewParts: __GBE_PREVIEW__, services })
  } else {
    await mountReaderApp(root, async () => {
      const { license, keys } = createPaidAccess(trust.bookId, parts, trust.publicKey.kid)
      const result = await license.unlock()
      if (!result.unlocked) throw new Error('Edition unavailable')
      return { ...services(), keys, library: createBundledLibrary({ trust, keys, channel }) }
    })
  }
  if (downloads && audio) {
    downloads.hidden = false
    window.addEventListener('pagehide', event => {
      if (!event.persisted) audio.dispose()
    })
  }
}

const root = document.getElementById('app')
if (root) void start(root).catch(() => {
  root.replaceChildren(document.createTextNode('Не удалось запустить читалку. Откройте приложение ещё раз.'))
})
