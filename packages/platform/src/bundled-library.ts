import { importSigningPublicKeyJwk } from '@gbe/crypto'
import type { KeyPort } from './ports.ts'
import { openBundledChapter, type BundledSource, type WebLibrary, type WebTrust } from './web-library.ts'

export interface BundledLibraryOptions {
  trust: WebTrust
  keys: KeyPort<CryptoKey>
  channel: 'ios' | 'android'
  license?: BundledSource['license']
  edition?: BundledSource['edition']
  fetch?: BundledSource['fetch']
}

export function createBundledLibrary({
  trust, keys, channel, license = 'store-paid', edition = 'full', fetch,
}: BundledLibraryOptions): WebLibrary {
  if (channel !== 'ios' && channel !== 'android') throw new Error('invalid-channel')
  if ((license !== 'store-paid' && license !== 'store-iap') ||
      (edition !== 'full' && (edition !== 'preview' || license !== 'store-iap'))) throw new Error('invalid-edition')
  const bookId = trust.bookId
  const jwk = { ...trust.publicKey }
  const request = fetch ?? globalThis.fetch.bind(globalThis)
  return {
    async openChapter(index = 0) {
      if (!Number.isSafeInteger(index) || index < 0) throw new RangeError('unknown-chapter')
      const source: BundledSource = {
        bookId, keys, channel, license, edition, fetch: request,
        publicKeys: new Map([[jwk.kid, await importSigningPublicKeyJwk(jwk)]]),
      }
      const chapter = await openBundledChapter(source, index)
      if (!chapter) throw new Error('missing-chapter')
      return chapter
    },
  }
}
