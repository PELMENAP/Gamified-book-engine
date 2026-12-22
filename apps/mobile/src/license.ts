import { Capacitor } from '@capacitor/core'
import { KeychainAccess, SecureStorage } from '@aparajita/capacitor-secure-storage'
import {
  createStoreKeys, createStorePaidLicense, createStoreIapLicense,
  type KeyPort, type LicensePort, type StoreKeyVault, type StoreProvider,
} from '@gbe/platform'

function requireDevice() {
  const platform = Capacitor.getPlatform()
  if (!Capacitor.isNativePlatform() || (platform !== 'ios' && platform !== 'android')) {
    throw new Error('native-storage-required')
  }
}

const vault: StoreKeyVault = {
  async read(name) {
    requireDevice()
    return SecureStorage.get(name, false, false)
  },
  async write(name, value) {
    requireDevice()
    await SecureStorage.set(name, value, false, false, KeychainAccess.whenUnlockedThisDeviceOnly)
  },
  async remove(name) {
    requireDevice()
    await SecureStorage.remove(name, false)
  },
}

export function createPaidAccess(
  bookId: string, parts: readonly [string, string], keyId: string,
): { keys: KeyPort<CryptoKey>; license: LicensePort } {
  requireDevice()
  const keys = createStoreKeys(vault, bookId, keyId, 'store-paid')
  return { keys, license: createStorePaidLicense(keys, parts) }
}

export function createPurchaseAccess(
  bookId: string, keyId: string, productId: string, provider: StoreProvider,
  parts: readonly [string, string], previewParts: readonly [string, string],
) {
  requireDevice()
  const keys = createStoreKeys(vault, bookId, keyId, 'store-iap', productId)
  const license = createStoreIapLicense({ keys, provider, productId, parts, previewParts })
  return { keys, license }
}
