import { gzipSync } from 'node:zlib'
import fc from 'fast-check'
import { TRACE_FORMAT, TRACE_MAX_BYTES, type TraceCode } from '@gbe/format'
import { describe, expect, it } from 'vitest'
import { decodeCodeFragment, encodeCodeFragment } from '../src/index.ts'

const code: TraceCode = { format: TRACE_FORMAT, bookId: 'book', contentVersion: 1, entries: [{ block: 'm001', flags: 1 }] }

function pack(text: string | Uint8Array) {
  return '#trace=' + gzipSync(text).toString('base64url')
}

describe('code fragments', () => {
  it('round-trips a bare fragment and a full link', async () => {
    const fragment = await encodeCodeFragment('trace', code)
    expect(fragment).toMatch(/^#trace=[a-zA-Z0-9_-]+$/)
    expect(await decodeCodeFragment('trace', fragment!)).toEqual(code)
    expect(await decodeCodeFragment('trace', 'https://example.test/book' + fragment)).toEqual(code)
    expect(await decodeCodeFragment('scene', fragment!)).toBeNull()
  })

  it.each([
    ['an empty string', ''],
    ['a script link', 'javascript:alert(1)#trace=AAAA'],
    ['a link with credentials', 'https://user:pass@example.test/' + pack('{}')],
    ['a wrong alphabet', '#trace=@@@@'],
    ['padding', pack('{}') + '='],
    ['uncompressed data', '#trace=' + Buffer.from('{}').toString('base64url')],
    ['non-canonical JSON', pack('{ "a": 1 }')],
    ['repeated keys', pack('{"a":1,"a":2}')],
    ['broken UTF-8', pack(new Uint8Array([0x22, 0xff, 0x22]))],
    ['a long input', '#trace=' + 'A'.repeat(TRACE_MAX_BYTES)],
  ])('rejects %s', async (_name, input) => {
    expect(await decodeCodeFragment('trace', input)).toBeNull()
  })

  it('stops a decompression bomb at the size limit', async () => {
    const bomb = pack(JSON.stringify('a'.repeat(TRACE_MAX_BYTES * 64)))
    expect(bomb.length).toBeLessThan(TRACE_MAX_BYTES)
    expect(await decodeCodeFragment('trace', bomb)).toBeNull()
  })

  it('does not encode an oversized code', async () => {
    const entries = Array.from({ length: TRACE_MAX_BYTES }, (_, i) => ({ block: 'm' + i, flags: 1 }))
    expect(await encodeCodeFragment('trace', { ...code, entries })).toBeNull()
  })

  it('resolves for arbitrary strings and damaged codes', async () => {
    const valid = (await encodeCodeFragment('trace', code))!
    const damaged = fc.tuple(fc.nat(valid.length - 1), fc.constantFrom('A', 'z', '0', '_', '')).map(
      ([at, char]) => valid.slice(0, at) + char + valid.slice(at + 1),
    )
    await fc.assert(fc.asyncProperty(fc.oneof(fc.string(), fc.string().map(text => '#trace=' + text), damaged), async input => {
      const value = await decodeCodeFragment('trace', input)
      if (value !== null) expect(await decodeCodeFragment('trace', input)).toEqual(value)
    }))
  })
})
