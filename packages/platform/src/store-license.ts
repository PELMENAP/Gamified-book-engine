import { fromHex, importAesGcmKey, isEditionKey, KEY_SIZE_BYTES, sha256Hex, toHex } from '@gbe/crypto'
import type { KeyPort, LicensePort, LicenseUnlockResult } from './ports.ts'

type KeyParts = readonly [string, string]

export interface StoreKeyVault {
  read(name: string): Promise<unknown>
  write(name: string, value: string): Promise<void>
  remove(name: string): Promise<void>
}

export interface StoreKeys extends KeyPort<CryptoKey> {
  install(parts: KeyParts): Promise<void>
}

export interface StoreEntitlement {
  productId: string
  status: 'owned' | 'revoked' | 'unowned' | 'pending' | 'cancelled'
  verified: boolean
}

export interface StoreProvider {
  purchase(productId: string): Promise<StoreEntitlement>
  restore(productId: string): Promise<StoreEntitlement>
  current(productId: string): Promise<StoreEntitlement>
}

export interface StoreIapOptions {
  keys: StoreKeys
  provider: StoreProvider
  productId: string
  parts: KeyParts
  previewParts: KeyParts
}

export interface StoreIapLicense extends LicensePort {
  readonly kind: 'store-iap'
  restore(): Promise<LicenseUnlockResult>
  refresh(): Promise<LicenseUnlockResult>
  loadPreviewKey(): Promise<CryptoKey>
}

function isKeyString(value: unknown): value is string {
  return typeof value === 'string' && value.length === KEY_SIZE_BYTES * 2 && /^[a-f0-9]+$/.test(value)
}

function assemble(parts: KeyParts): Uint8Array {
  if (!Array.isArray(parts) || parts.length !== 2 || !isKeyString(parts[0]) || !isKeyString(parts[1])) {
    throw new Error('invalid-key-parts')
  }
  const left = fromHex(parts[0])
  const right = fromHex(parts[1])
  for (let i = 0; i < KEY_SIZE_BYTES; i++) left[i] = left[i]! ^ right[i]!
  right.fill(0)
  return left
}

function validId(value: string) {
  return typeof value === 'string' && value.length <= 256 && !!value.trim()
}

export function createStoreKeys(
  vault: StoreKeyVault, bookId: string, keyId: string, kind: 'store-paid' | 'store-iap', productId = '',
): StoreKeys {
  if (!validId(bookId) || !validId(keyId) || (kind === 'store-iap' && !validId(productId))) {
    throw new Error('invalid-store-scope')
  }
  const scope = new TextEncoder().encode(JSON.stringify([kind, bookId, keyId, productId, 'full']))
  const name = async () => 'gbe-edition-' + await sha256Hex(scope)
  const pending = new WeakMap<CryptoKey, Uint8Array>()
  const keys: StoreKeys = {
    async loadEditionKey() {
      const data = await vault.read(await name())
      if (data === null) return null
      if (!isKeyString(data)) throw new Error('invalid-stored-key')
      const raw = fromHex(data)
      try {
        return await importAesGcmKey(raw, ['encrypt', 'decrypt'])
      } finally {
        raw.fill(0)
      }
    },
    async storeEditionKey(key) {
      const raw = pending.get(key)
      if (!raw || !isEditionKey(key)) throw new Error('unbound-store-key')
      pending.delete(key)
      await vault.write(await name(), toHex(raw))
    },
    async clearEditionKey() {
      await vault.remove(await name())
    },
    async install(parts) {
      const raw = assemble(parts)
      try {
        const key = await importAesGcmKey(raw, ['encrypt', 'decrypt'])
        pending.set(key, raw)
        await keys.storeEditionKey(key)
      } finally {
        raw.fill(0)
      }
    },
  }
  return keys
}

async function available(keys: StoreKeys): Promise<boolean> {
  try {
    return isEditionKey(await keys.loadEditionKey())
  } catch {
    return false
  }
}

async function provision(keys: StoreKeys, parts: KeyParts): Promise<LicenseUnlockResult> {
  try {
    await keys.install(parts)
    if (await available(keys)) return { unlocked: true }
  } catch {
    return { unlocked: false, error: 'storage-failed' }
  }
  return { unlocked: false, error: 'storage-failed' }
}

export function createStorePaidLicense(keys: StoreKeys, parts: KeyParts): LicensePort {
  return {
    kind: 'store-paid',
    isUnlocked: () => available(keys),
    async unlock(input) {
      if (input !== undefined) return { unlocked: false, error: 'unsupported-input' }
      if (await available(keys)) return { unlocked: true }
      return provision(keys, parts)
    },
  }
}

export function createStoreIapLicense(options: StoreIapOptions): StoreIapLicense {
  const { keys, productId, provider, parts, previewParts } = options
  if (!validId(productId)) throw new Error('invalid-store-product')
  let busy = false
  let blocked = false
  async function request(action: 'purchase' | 'restore' | 'current'): Promise<LicenseUnlockResult> {
    if (busy) return { unlocked: false, error: 'busy' }
    busy = true
    try {
      if (action === 'purchase' && !blocked && isEditionKey(await keys.loadEditionKey())) return { unlocked: true }
      const entitlement = await provider[action](productId)
      if (entitlement?.productId !== productId || entitlement.verified !== true) {
        return { unlocked: false, error: 'unverified' }
      }
      switch (entitlement.status) {
        case 'owned': {
          const result = await provision(keys, parts)
          if (result.unlocked) blocked = false
          return result
        }
        case 'revoked':
        case 'unowned':
          blocked = true
          await keys.clearEditionKey()
          return { unlocked: false, error: entitlement.status }
        case 'pending':
        case 'cancelled':
          return { unlocked: false, error: entitlement.status }
        default:
          return { unlocked: false, error: 'unverified' }
      }
    } catch {
      return { unlocked: false, error: 'unavailable' }
    } finally {
      busy = false
    }
  }
  return {
    kind: 'store-iap',
    isUnlocked: async () => !blocked && await available(keys),
    async unlock(input) {
      if (input !== undefined) return { unlocked: false, error: 'unsupported-input' }
      return request('purchase')
    },
    restore: () => request('restore'),
    refresh: () => request('current'),
    async loadPreviewKey() {
      const raw = assemble(previewParts)
      try {
        return await importAesGcmKey(raw, ['encrypt', 'decrypt'])
      } finally {
        raw.fill(0)
      }
    },
  }
}
