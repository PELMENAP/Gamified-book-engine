import { registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import { App } from '@capacitor/app'
import type { SaveFile } from '@gbe/format'
import {
  createBundledLibrary, type KeyPort, type StoragePort, type StoreEntitlement, type StoreProvider, type WebTrust,
} from '@gbe/platform'
import { mountReaderApp, type ReaderPlatform } from '@gbe/pwa/reader'
import { mountPurchases, type StoreProduct } from './purchases.ts'

interface NativeStore {
  finish(args: { productId: string }): Promise<void>
  addListener(event: 'entitlementChanged', listener: () => void): Promise<PluginListenerHandle>
  getProduct(args: { productId: string }): Promise<StoreProduct>
  purchase(args: { productId: string }): Promise<StoreEntitlement>
  current(args: { productId: string }): Promise<StoreEntitlement>
  restore(args: { productId: string }): Promise<StoreEntitlement>
}

const native = registerPlugin<NativeStore>('GbeStore')
const provider: StoreProvider = {
  purchase: productId => native.purchase({ productId }),
  current: productId => native.current({ productId }),
  restore: productId => native.restore({ productId }),
}

function previewStorage(): StoragePort {
  let slot: SaveFile | null = null
  return {
    async loadSave(bookId) {
      return slot?.bookId === bookId ? structuredClone(slot) : null
    },
    async writeSave(save) {
      slot = structuredClone(save)
    },
    async deleteSave() {
      slot = null
    },
    async deleteLog() {
      if (slot) slot = { ...slot, chapters: [], highlights: [], lastOpenedAt: 0 }
    },
    async requestPersistence() {
      return { supported: false, persisted: false }
    },
  }
}

function previewKey(key: CryptoKey): KeyPort<CryptoKey> {
  let active: CryptoKey | null = key
  return {
    async loadEditionKey() { return active },
    async clearEditionKey() { active = null },
    async storeEditionKey() { throw new Error('read-only-preview') },
  }
}

interface StoreReader {
  channel: 'ios' | 'android'
  trust: WebTrust
  product: string
  parts: readonly [string, string]
  previewParts: readonly [string, string]
  services(): Omit<ReaderPlatform, 'keys' | 'library'>
}

export async function mountStoreReader(host: HTMLElement, config: StoreReader) {
  const { channel, trust, product, parts, previewParts, services } = config
  const temporary = previewStorage()
  async function open(view: HTMLElement, keys: KeyPort<CryptoKey>, lifetime: AbortSignal, preview: boolean) {
    const library = createBundledLibrary({
      channel, trust, keys, license: 'store-iap', edition: preview ? 'preview' : 'full',
    })
    await mountReaderApp(view, async () => {
      const platform = services()
      return { ...platform, keys, library, lifetime, preview, storage: preview ? temporary : platform.storage }
    })
    if (!lifetime.aborted && !view.querySelector('.gbe-shell-root')) throw new Error('Reader unavailable')
    if (!lifetime.aborted && !preview && channel === 'ios') {
      await native.finish({ productId: product }).catch(() => undefined)
    }
    return async () => {
      if (preview) await keys.clearEditionKey()
    }
  }
  const screen = mountPurchases(host, {
    bookId: trust.bookId,
    keyId: trust.publicKey.kid,
    productId: product,
    parts,
    previewParts,
    provider,
    getProduct: productId => native.getProduct({ productId }),
    openFull: (view, keys, signal) => open(view, keys, signal, false),
    openPreview: (view, key, signal) => open(view, previewKey(key), signal, true),
  })
  const updates = channel === 'ios'
    ? native.addListener('entitlementChanged', () => void screen.refresh()).catch(() => null)
    : null
  const listener = App.addListener('appStateChange', state => {
    if (state.isActive) void screen.refresh()
  }).catch(() => null)
  window.addEventListener('pagehide', event => {
    if (event.persisted) return
    void listener.then(handle => handle?.remove())
    void updates?.then(handle => handle?.remove())
    void screen.dispose()
  })
  await screen.ready
}
