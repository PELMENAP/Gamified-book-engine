import {
  ACTIVATION_FILE_BYTES,
  activationFilename,
  isEditionKey,
  normalizeActivationCode,
  unwrapActivationKey,
} from '@gbe/crypto'
import type { KeyPort, LicensePort, LicenseUnlockResult } from './ports.ts'

export interface WebCodeLicenseOptions {
  bookId: string
  keys: KeyPort<CryptoKey>
  fetch?: (path: string, init: RequestInit) => Promise<Response>
}

async function readActivationFile(response: Response): Promise<Uint8Array | null> {
  const { body } = response
  if (body === null) return null
  const length = response.headers.get('content-length')
  if (length !== null && length !== String(ACTIVATION_FILE_BYTES)) {
    await body.cancel()
    return null
  }
  const reader = body.getReader()
  const bytes = new Uint8Array(ACTIVATION_FILE_BYTES)
  let used = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) return used === bytes.length ? bytes : null
      if (!value.byteLength || value.byteLength > bytes.length - used) {
        await reader.cancel()
        return null
      }
      bytes.set(value, used)
      used += value.byteLength
    }
  } finally {
    reader.releaseLock()
  }
}

export function createWebCodeLicense({ bookId, keys, fetch }: WebCodeLicenseOptions): LicensePort {
  if (!bookId.trim()) throw new Error('invalid-edition')

  return {
    kind: 'code',
    async isUnlocked() {
      try {
        return isEditionKey(await keys.loadEditionKey())
      } catch {
        return false
      }
    },
    async unlock(input): Promise<LicenseUnlockResult> {
      try {
        if (isEditionKey(await keys.loadEditionKey())) return { unlocked: true }
      } catch {
        return { unlocked: false, error: 'storage-failed' }
      }
      const code = typeof input === 'string' ? normalizeActivationCode(input) : null
      if (code === null) return { unlocked: false, error: 'invalid-code' }

      let key: CryptoKey | null
      try {
        const path = `/v/${await activationFilename(code)}`
        const response = await (fetch ?? globalThis.fetch)(path, {
          mode: 'same-origin',
          cache: 'no-store',
          credentials: 'omit',
          redirect: 'error',
          referrerPolicy: 'no-referrer',
        })
        if (response.status !== 200 || response.redirected) {
          await response.body?.cancel()
          return { unlocked: false, error: 'unavailable' }
        }
        const bytes = await readActivationFile(response)
        key = bytes === null ? null : await unwrapActivationKey(code, bookId, bytes)
      } catch {
        return { unlocked: false, error: 'unavailable' }
      }
      if (!isEditionKey(key)) return { unlocked: false, error: 'invalid-file' }

      try {
        await keys.storeEditionKey(key)
        return { unlocked: true }
      } catch {
        return { unlocked: false, error: 'storage-failed' }
      }
    },
  }
}
