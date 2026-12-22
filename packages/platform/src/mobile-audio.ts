import { verifyPackDigest } from '@gbe/crypto'
import { readBytes } from './web-packs.ts'

export interface AudioAsset {
  url: string
  size: number
  sha256: string
}

export interface AudioFiles {
  read(name: string): Promise<Uint8Array | null>
  writeAtomic(name: string, bytes: Uint8Array, signal?: AbortSignal): Promise<void>
}

export interface AudioDownloadsOptions {
  files: AudioFiles
  confirm(sizeBytes: number): boolean | Promise<boolean>
  fetch?: (url: string, options: RequestInit) => Promise<Response>
}

export type AudioDownloadResult = 'ready' | 'cancelled' | 'invalid' | 'unavailable'

const MAX_AUDIO_BYTES = 32 * 1024 * 1024
const DOWNLOAD_TIMEOUT_MS = 120000

function descriptor(asset: AudioAsset) {
  if (!asset || typeof asset.url !== 'string' || asset.url.length > 2048 ||
      typeof asset.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(asset.sha256) ||
      !Number.isSafeInteger(asset.size) || asset.size <= 0 || asset.size > MAX_AUDIO_BYTES) return null
  try {
    const url = new URL(asset.url)
    if (url.protocol !== 'https:' || url.username || url.password || url.hash) return null
    const { size, sha256 } = asset
    return { url: url.href, size, sha256, file: sha256 + '.bin' }
  } catch {
    return null
  }
}

export function createAudioDownloads({ files, confirm, fetch }: AudioDownloadsOptions) {
  const request = fetch ?? globalThis.fetch.bind(globalThis)

  async function read(asset: AudioAsset): Promise<Uint8Array | null> {
    const entry = descriptor(asset)
    if (!entry) return null
    try {
      const bytes = await files.read(entry.file)
      return bytes && (await verifyPackDigest(bytes, entry)).ok ? bytes : null
    } catch {
      return null
    }
  }

  async function download(asset: AudioAsset, signal?: AbortSignal): Promise<AudioDownloadResult> {
    const entry = descriptor(asset)
    if (!entry) return 'invalid'
    if (signal?.aborted) return 'cancelled'
    const controller = new AbortController()
    const cancel = () => controller.abort()
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      if (await read(entry)) return signal?.aborted ? 'cancelled' : 'ready'
      if (signal?.aborted || await confirm(entry.size) !== true || signal?.aborted) return 'cancelled'
      signal?.addEventListener('abort', cancel, { once: true })
      timer = setTimeout(cancel, DOWNLOAD_TIMEOUT_MS)
      const response = await request(entry.url, {
        cache: 'no-store', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
        signal: controller.signal,
      })
      const bytes = await readBytes(response, entry.size)
      if (!(await verifyPackDigest(bytes, entry)).ok) return 'invalid'
      controller.signal.throwIfAborted()
      await files.writeAtomic(entry.file, bytes, controller.signal)
      return 'ready'
    } catch {
      return signal?.aborted ? 'cancelled' : 'unavailable'
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', cancel)
    }
  }

  return { read, download }
}
