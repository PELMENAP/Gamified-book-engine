import { toArrayBufferBytes } from './keys.ts'

export const DEFAULT_MAX_DECOMPRESSED_BYTES = 4 * 1024 * 1024

export type InflateError = 'oversize' | 'decompress-failed'

export type InflateResult =
  | { ok: true; bytes: Uint8Array<ArrayBuffer> }
  | { ok: false; error: InflateError }

function concatChunks(chunks: readonly Uint8Array[], totalLength: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(new ArrayBuffer(totalLength))
  let offset = 0
  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i]
    if (chunk === undefined) continue
    out.set(chunk, offset)
    offset += chunk.byteLength
  }
  return out
}

export async function deflateRaw(bytes: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  const stream = new CompressionStream('deflate-raw')
  const writer = stream.writable.getWriter()
  const writePromise = writer.write(toArrayBufferBytes(bytes)).then(() => writer.close())
  const reader = stream.readable.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      if (value !== undefined) {
        chunks.push(value)
        total += value.byteLength
      }
    }
    await writePromise
    return concatChunks(chunks, total)
  } finally {
    reader.releaseLock()
  }
}

export async function inflateRaw(
  bytes: Uint8Array,
  maxOutputBytes: number = DEFAULT_MAX_DECOMPRESSED_BYTES,
): Promise<InflateResult> {
  if (!Number.isInteger(maxOutputBytes) || maxOutputBytes < 0) {
    return { ok: false, error: 'oversize' }
  }
  const stream = new DecompressionStream('deflate-raw')
  const writer = stream.writable.getWriter()
  const writePromise = writer
    .write(toArrayBufferBytes(bytes))
    .then(() => writer.close())
    .catch(() => undefined)
  const reader = stream.readable.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      if (value === undefined) continue
      total += value.byteLength
      if (total > maxOutputBytes) {
        await reader.cancel().catch(() => undefined)
        await writer.abort().catch(() => undefined)
        return { ok: false, error: 'oversize' }
      }
      chunks.push(value)
    }
    await writePromise
    return { ok: true, bytes: concatChunks(chunks, total) }
  } catch {
    return { ok: false, error: 'decompress-failed' }
  } finally {
    reader.releaseLock()
  }
}
