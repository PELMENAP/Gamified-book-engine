import { TRACE_MAX_BYTES, type SceneCode, type TraceCode } from '@gbe/format'

type CodeKind = 'trace' | 'scene'
const ALPHABET = /^[a-zA-Z0-9_-]+$/

async function transform(input: Uint8Array<ArrayBuffer>, compress: boolean) {
  const stream = compress ? new CompressionStream('gzip') : new DecompressionStream('gzip')
  const reader = new Blob([input]).stream().pipeThrough(stream).getReader()
  const output = new Uint8Array(TRACE_MAX_BYTES)
  let length = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) return output.subarray(0, length)
      if (value.length > output.length - length) {
        await reader.cancel()
        return null
      }
      output.set(value, length)
      length += value.length
    }
  } finally {
    reader.releaseLock()
  }
}

function base64url(bytes: Uint8Array) {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

function fromBase64url(value: string) {
  if (!ALPHABET.test(value) || value.length % 4 === 1) return null
  const binary = atob(value.replaceAll('-', '+').replaceAll('_', '/'))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i)
  return base64url(bytes) === value ? bytes : null
}

export async function encodeCodeFragment(kind: 'trace', code: TraceCode): Promise<string | null>
export async function encodeCodeFragment(kind: 'scene', code: SceneCode): Promise<string | null>
export async function encodeCodeFragment(kind: CodeKind, code: TraceCode | SceneCode): Promise<string | null> {
  try {
    const bytes = new TextEncoder().encode(JSON.stringify(code))
    if (bytes.length > TRACE_MAX_BYTES) return null
    const packed = await transform(bytes, true)
    if (!packed) return null
    const fragment = '#' + kind + '=' + base64url(packed)
    return fragment.length <= TRACE_MAX_BYTES ? fragment : null
  } catch {
    return null
  }
}

export async function decodeCodeFragment(kind: CodeKind, input: string): Promise<unknown> {
  try {
    if (typeof input !== 'string' || input.length > TRACE_MAX_BYTES) return null
    let fragment = input
    if (!input.startsWith('#')) {
      if (!/^https?:\/\//i.test(input) || /\s/.test(input)) return null
      const url = new URL(input)
      if (url.username || url.password) return null
      fragment = url.hash
    }
    const prefix = '#' + kind + '='
    if (!fragment.startsWith(prefix)) return null
    const packed = fromBase64url(fragment.slice(prefix.length))
    if (!packed) return null
    const bytes = await transform(packed, false)
    if (!bytes) return null
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
    const value: unknown = JSON.parse(text)
    return JSON.stringify(value) === text ? value : null
  } catch {
    return null
  }
}
