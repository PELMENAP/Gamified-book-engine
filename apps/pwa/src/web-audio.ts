interface WebTrack {
  sha256: string
  size: number
}

declare const __GBE_WEB_AUDIO__: Readonly<Record<string, WebTrack>> | null

const MAX_AUDIO_BYTES = 8 * 1024 * 1024
const DOWNLOAD_TIMEOUT_MS = 30000

async function digest(bytes: Uint8Array<ArrayBuffer>) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  let hex = ''
  for (const byte of hash) hex += byte.toString(16).padStart(2, '0')
  return hex
}

async function loadTrack({ sha256, size }: WebTrack): Promise<ArrayBuffer> {
  if (!Number.isSafeInteger(size) || size <= 0 || size > MAX_AUDIO_BYTES || !/^[a-f0-9]{64}$/.test(sha256)) {
    throw new Error('Invalid audio descriptor')
  }
  const response = await fetch('/audio/' + sha256 + '.mp3', {
    mode: 'same-origin', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
    signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
  })
  if (response.status !== 200 || response.redirected || !response.body) {
    await response.body?.cancel()
    throw new Error('Unavailable audio track')
  }
  const bytes = new Uint8Array(size)
  let offset = 0
  const reader = response.body.getReader()
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value.byteLength || value.byteLength > size - offset) {
        await reader.cancel()
        throw new Error('Invalid audio length')
      }
      bytes.set(value, offset)
      offset += value.byteLength
    }
  } finally {
    reader.releaseLock()
  }
  if (offset !== size || await digest(bytes) !== sha256) throw new Error('Invalid audio file')
  return bytes.buffer
}

export function createWebAudioSource() {
  const catalog = typeof __GBE_WEB_AUDIO__ === 'undefined' ? null : __GBE_WEB_AUDIO__
  if (!catalog) return {}
  return {
    async fetchAudio(track: string) {
      if (!/^[a-zA-Z0-9_-][a-zA-Z0-9._-]{0,127}$/.test(track)) throw new Error('Invalid track')
      const id = await digest(new TextEncoder().encode(track))
      const entry = catalog[id]
      if (!entry) throw new Error('Missing audio track')
      return loadTrack(entry)
    },
  }
}
