import { spawnSync } from 'node:child_process'
import {
  cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  constantTimeEqual, decodeKeyring, decryptPack, deriveChunkIdHash, derivePackFilename, importSigningPublicKeyJwk,
  toHex, verifyPackDigest, verifySignedManifest,
} from '@gbe/crypto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildTestChannel } from '../src/encrypt.ts'
import { decodeCompiledChapter, runChapterPipeline } from '../src/index.ts'
import { loadExistingTestKeys } from '../src/test-keys.ts'

const CLI = join(import.meta.dirname, '..', 'src', 'cli.ts')
const CLI_TEST_TIMEOUT_MS = 15_000
const FIXTURES = join(import.meta.dirname, 'fixtures')
const BOOK_ID = 'smoke-fixture'
let root: string
let book: string
let web: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'gbe-encrypt-'))
  book = join(root, 'book')
  web = join(root, 'dist', 'web')
  cpSync(FIXTURES, book, { recursive: true })
})

afterEach(() => rmSync(root, { recursive: true, force: true }))

function run(...flags: string[]) {
  return spawnSync(process.execPath, [CLI, 'build', '--target=encrypt', `--book=${book}`, ...flags], {
    cwd: root, encoding: 'utf8',
  })
}

function read(name: string) {
  return readFileSync(join(web, name))
}

async function verifyBuild() {
  const pub = JSON.parse(read('signing-public.jwk.json').toString('utf8'))
  expect(pub).not.toHaveProperty('d')
  const publicKey = await importSigningPublicKeyJwk(pub)
  const envelope = JSON.parse(read('manifest.json').toString('utf8'))
  const verified = await verifySignedManifest(envelope, new Map([[pub.kid, publicKey]]), { expectedBookId: BOOK_ID })
  if (!verified.ok) throw new Error(verified.error)
  const { manifest } = verified
  for (const entry of [...manifest.packs, ...manifest.assets]) {
    expect(await verifyPackDigest(read(entry.file), entry)).toEqual({ ok: true })
  }
  const keys = await loadExistingTestKeys(root, BOOK_ID, 'full')
  const ring = await decodeKeyring(read('keyring.bin'), keys.ek)
  if (!ring.ok) throw new Error(ring.error)
  expect(ring.entries.length).toBe(manifest.packs.length)
  const nonces: string[] = []
  for (const pack of manifest.packs) {
    expect(pack.file).toMatch(/^[a-z2-7]{26}\.bin$/)
    const bytes = new Uint8Array(read(pack.file))
    const item = ring.entries[nonces.length]!
    expect(item.isPreview).toBe(false)
    expect(item.contentVersion).toBe(manifest.contentVersion)
    const result = await decryptPack(bytes, { cek: item.key })
    if (!result.ok) throw new Error(result.error)
    const { header, plaintext } = result
    expect(header.contentVersion).toBe(manifest.contentVersion)
    expect(header.chunkIdHash).toEqual(item.chunkIdHash)
    nonces.push(toHex(header.nonce))
    const text = new TextDecoder().decode(plaintext)
    const { chapterId } = JSON.parse(text)
    const chunkId = `${pack.kind}:${chapterId}`
    expect(header.chunkIdHash).toEqual(await deriveChunkIdHash(chunkId))
    expect(pack.file).toBe(await derivePackFilename(keys.master, chunkId))
    const expected = runChapterPipeline({ bookDir: book, target: 'text', chapterId }).chapter!
    if (pack.kind === 'chapter') {
      expect(decodeCompiledChapter(text)).toEqual(expected)
    } else {
      expect(JSON.parse(text)).toMatchObject({
        bookId: BOOK_ID, chapterId, partId: '01', title: 'Проверка сборки', defaultLocale: 'ru',
        deck: { cards: expect.any(Array) }, laws: expect.any(Array), blockOrder: expected.blocks.map((block) => block.id),
      })
    }
  }
  return { manifest, nonces, keys }
}

describe('encrypted channel builds', () => {
  it('signs the full chapter IR and reader metadata in book order with no private data in the output', async () => {
    const part = join(book, 'parts', '01')
    mkdirSync(join(part, 'ch02'))
    writeFileSync(join(part, 'part.yaml'), 'id: "01"\ntitle: {ru: Тест}\nchapters: [ch02, ch01]\n')
    writeFileSync(join(part, 'ch02', 'scene.bmd'), '::scene{id=ch02.s01}\n\n::core\nСтало тихо. ^c002\n::end\n')
    const result = run('--channel=web', '--test-keys')
    expect(result.status, result.stderr).toBe(0)
    const { manifest, keys } = await verifyBuild()
    expect(manifest.packs.map((entry) => entry.kind)).toEqual(['chapter', 'deck', 'chapter', 'deck'])
    expect(manifest.packs[0]?.file).toBe(await derivePackFilename(keys.master, 'chapter:ch02'))
    expect(manifest.assets.map((entry) => entry.file)).toEqual(['keyring.bin', 'channel.json'])
    expect(JSON.parse(read('channel.json').toString())).toEqual({
      channel: 'web', license: 'code', packs: 'downloaded', serviceWorker: true, edition: 'full',
    })
    const files = readdirSync(web)
    expect(files.sort()).toEqual([
      'manifest.json', 'keyring.bin', 'channel.json', 'signing-public.jwk.json', ...manifest.packs.map((item) => item.file),
    ].sort())
    const output = Buffer.concat([Buffer.from(result.stdout + result.stderr), ...files.map(read)])
    for (const value of [
      'Стало тихо', 'Проверка сборки', 'Вдоль стены', 'ch01.s01', 'ch02.s01', 'card.notes',
      Buffer.from(keys.master), Buffer.from(keys.ek), toHex(keys.master), toHex(keys.ek),
    ]) expect(output.includes(value)).toBe(false)
    await expect(loadExistingTestKeys(root, BOOK_ID, 'preview')).rejects.toThrow()
    await expect(loadExistingTestKeys(root, 'another-book', 'full')).rejects.toThrow()
  })

  it('reuses test credentials and opaque names, rotates nonces and preserves activation files', async () => {
    await buildTestChannel(root, book, 'web', false)
    const first = await verifyBuild()
    const ring = read('keyring.bin')
    const publicKey = read('signing-public.jwk.json')
    mkdirSync(join(web, 'v'))
    writeFileSync(join(web, 'v', 'blob.bin'), 'opaque')
    await buildTestChannel(root, book, 'web', false)
    const next = await verifyBuild()
    expect(read('signing-public.jwk.json')).toEqual(publicKey)
    expect(constantTimeEqual(first.keys.ek, next.keys.ek)).toBe(true)
    expect(next.manifest.packs.map((p) => p.file)).toEqual(first.manifest.packs.map((p) => p.file))
    expect(new Set([...first.nonces, ...next.nonces]).size).toBe(4)
    expect(read('keyring.bin').equals(ring)).toBe(false)
    expect(read('v/blob.bin').toString()).toBe('opaque')
    writeFileSync(join(web, 'old.txt'), 'stale')
    await expect(buildTestChannel(root, book, 'web', false)).rejects.toThrow('Unmanaged')
    expect(read('old.txt').toString()).toBe('stale')
  })

  it.each(['ios', 'android'])('uses a bundled store profile for %s', async (channel) => {
    await buildTestChannel(root, book, channel, false)
    expect(JSON.parse(readFileSync(join(root, 'dist', channel, 'channel.json'), 'utf8'))).toEqual({
      channel, license: 'store-paid', packs: 'bundled', serviceWorker: false, edition: 'full',
    })
  })

  it('requires explicit test mode, a known channel and the full graph', () => {
    for (const flags of [
      ['--channel=web'], ['--test-keys'], ['--channel=../keys', '--test-keys'],
      ['--channel=web', '--test-keys', '--release'], ['--channel=web', '--test-keys', '--cards=notes'],
    ]) expect(run(...flags).status).toBe(1)
    expect(existsSync(join(root, 'keys'))).toBe(false)
    expect(existsSync(join(root, 'dist'))).toBe(false)
  }, CLI_TEST_TIMEOUT_MS)

  it('rejects nested locks and layer locks before generating keys', async () => {
    const chapter = join(book, 'parts', '01', 'ch01')
    const lock = '::lock{id=lk01}\n::recap\nЗакрытый текст. ^l001\n::end\n::end\n'
    writeFileSync(join(chapter, 'extra.bmd'), `::scene{id=ch01.s02}\n\n::optional\n${lock}::end\n`)
    const result = runChapterPipeline({ bookDir: book, target: 'encrypt' })
    expect(result.errors.join(' ')).toContain('unprotected-lock')
    await expect(buildTestChannel(root, book, 'web', false)).rejects.toThrow()
    rmSync(join(chapter, 'extra.bmd'))
    writeFileSync(join(chapter, 'extra.notes.bmd'), `::layer{when=card.notes}\n\n::after ^f001\n${lock}`)
    await expect(buildTestChannel(root, book, 'web', false)).rejects.toThrow()
    expect(existsSync(join(root, 'keys'))).toBe(false)
  })

  it('does not follow a linked key directory or log malformed key data', async () => {
    symlinkSync(book, join(root, 'keys'), 'junction')
    await expect(buildTestChannel(root, book, 'web', false)).rejects.toThrow()
    expect(existsSync(join(book, 'gbe-test'))).toBe(false)
    rmSync(join(root, 'keys'))
    await buildTestChannel(root, book, 'web', false)
    const dir = join(root, 'keys', 'gbe-test')
    const path = join(dir, readdirSync(dir)[0]!)
    writeFileSync(path, 'sensitive-test-marker')
    const failed = run('--channel=web', '--test-keys')
    expect(failed.status).toBe(1)
    expect(failed.stderr + failed.stdout).not.toContain('sensitive-test-marker')
    expect(readFileSync(path, 'utf8')).toBe('sensitive-test-marker')
  })
})
