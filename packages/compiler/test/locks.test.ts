import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  activationFilename, constantTimeEqual, decodeKeyringWithKey, decryptPack, deriveCek, deriveChunkIdHash,
  derivePackFilename, MAX_LOCK_ITERATIONS, sha256Hex, unlockKnowledgeLock, unwrapActivationKey, verifyPackDigest,
  verifySignedManifest,
} from '@gbe/crypto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { issueTestCodes } from '../src/codes.ts'
import { buildTestChannel } from '../src/encrypt.ts'
import { decodeCompiledChapter } from '../src/ir-codec.ts'
import { loadExistingTestKeys } from '../src/test-keys.ts'

const CLI = join(import.meta.dirname, '..', 'src', 'cli.ts')
const BOOK_ID = 'smoke-fixture'
const PARAMS = 'id=lilac answers="сирень|куст сирени" hint=lock-lilac-hint'
const LOCK = `::lock{${PARAMS}}
Под окном качались ветви.{if fact.hidden: Послышался шорох.} ^l001
::print
Бумажная вставка. ^p001
::end
@reader — Кто здесь? ^l002
::end`
let root: string
let book: string
let part: string
let chapter: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'gbe-locks-'))
  book = join(root, 'book')
  part = join(book, 'parts', '01')
  chapter = join(part, 'ch01')
  cpSync(join(import.meta.dirname, 'fixtures'), book, { recursive: true })
})

afterEach(() => rmSync(root, { recursive: true, force: true }))

function scene(source: string) {
  writeFileSync(join(chapter, 'extra.bmd'), `::scene{id=ch01.s02}\n${source}\n`)
}

function secondChapter(source: string) {
  mkdirSync(join(part, 'ch02'))
  writeFileSync(join(part, 'part.yaml'), 'id: "01"\ntitle: {ru: Тест}\nchapters: [ch01, ch02]\n')
  writeFileSync(join(part, 'ch02', 'scene.bmd'), `::scene{id=ch02.s01}\n${source}\n`)
}

function run(...flags: string[]) {
  return spawnSync(process.execPath, [CLI, 'build', '--target=encrypt', '--channel=web', '--test-keys', ...flags], {
    cwd: root, encoding: 'utf8',
  })
}

function read(file: string) {
  return readFileSync(join(root, 'dist', 'web', file))
}

describe('encrypted knowledge locks', () => {
  it('isolates two locks, signs their packs after regular pairs and issues usable activation codes', async () => {
    scene(`::optional
${LOCK}
::end
::lock{hint=other-hint answers="груша" id=other}
Открылся сад. ^l003
::end`)
    secondChapter('Утром похолодало. ^c002')
    const result = run('--lock-iterations=2')
    expect(result.status, result.stderr).toBe(0)
    const keys = await loadExistingTestKeys(root, BOOK_ID, 'full')
    const checked = await verifySignedManifest(JSON.parse(read('manifest.json').toString()),
      new Map([[keys.keyId, keys.publicKey]]), { expectedBookId: BOOK_ID })
    if (!checked.ok) throw new Error(checked.error)
    const { packs, assets, contentVersion } = checked.manifest
    expect(packs.map((p) => p.kind)).toEqual(['chapter', 'deck', 'chapter', 'deck', 'lock', 'lock'])
    for (const entry of [...packs, ...assets]) {
      expect(await verifyPackDigest(read(entry.file), entry)).toEqual({ ok: true })
    }

    const { sales } = await issueTestCodes(root, book, 1)
    const code = readFileSync(join(root, sales), 'utf8').trim()
    const ek = await unwrapActivationKey(code, BOOK_ID, read(join('v', await activationFilename(code))))
    if (!ek) throw new Error('Invalid activation')
    const ring = await decodeKeyringWithKey(read('keyring.bin'), ek)
    if (!ring.ok) throw new Error(ring.error)
    expect(ring.entries).toHaveLength(4)
    const regular = []
    for (const [index, entry] of ring.entries.entries()) {
      const pack = packs[index]!
      const decrypted = await decryptPack(read(pack.file), { cek: entry.key })
      if (!decrypted.ok) throw new Error(decrypted.error)
      regular.push(new TextDecoder().decode(decrypted.plaintext))
    }
    const text = regular.join('\n') + result.stdout + result.stderr
    for (const term of ['сирень', 'куст сирени', 'груша', 'Под окном', 'шорох', 'hidden', 'здесь', 'Открылся сад', 'Бумажная']) {
      expect(text).not.toContain(term)
      expect(text).not.toContain(await sha256Hex(new TextEncoder().encode(term)))
    }
    const placeholders = decodeCompiledChapter(regular[0]!).blocks.filter((block) => block.kind === 'lock')
    expect(placeholders).toMatchObject([
      { id: 'l001', runs: [], wordCount: 0, optional: true },
      { id: 'l003', runs: [], wordCount: 0, optional: false },
    ])
    expect(JSON.parse(regular[3]!)).not.toHaveProperty('locks')
    const { locks, blockOrder } = JSON.parse(regular[1]!)
    expect(blockOrder).toContain('l001')
    expect(blockOrder).not.toContain('l002')
    expect(locks).toEqual([
      { lockId: 'lilac', hint: 'lock-lilac-hint', blockId: 'l001', file: packs[4]!.file,
        record: { format: 1, iterations: 2, copies: [expect.any(String), expect.any(String)] } },
      { lockId: 'other', hint: 'other-hint', blockId: 'l003', file: packs[5]!.file,
        record: { format: 1, iterations: 2, copies: [expect.any(String)] } },
    ])
    for (const { lockId, file, record } of locks) {
      const context = { lockId, bookId: BOOK_ID, contentVersion }
      const chunk = `lock:${lockId}`
      expect(file).toBe(await derivePackFilename(keys.master, chunk))
      const hash = await deriveChunkIdHash(chunk)
      const expected = await deriveCek(keys.master, BOOK_ID, chunk, contentVersion)
      expect(ring.entries.some((item) => constantTimeEqual(item.chunkIdHash, hash) ||
        constantTimeEqual(item.key, expected))).toBe(false)
      expect(await unlockKnowledgeLock(context, record, 'ель')).toBeNull()
      const first = lockId === 'lilac'
      for (const answer of first ? ['Сирень', 'куст сирени', 'КУСТ  СИРЕНИ!'] : ['груша']) {
        const cek = await unlockKnowledgeLock(context, record, answer)
        if (!cek) throw new Error('Lock failed')
        expect(constantTimeEqual(cek, expected)).toBe(true)
        const result = await decryptPack(read(file), { cek })
        if (!result.ok) throw new Error(result.error)
        expect(constantTimeEqual(result.header.chunkIdHash, hash)).toBe(true)
        const ir = decodeCompiledChapter(new TextDecoder().decode(result.plaintext))
        expect(ir.chapterId).toBe('ch01')
        expect(ir.blocks.map((b) => b.id)).toEqual(first ? ['l001', 'l002'] : ['l003'])
        expect(ir.strings).toEqual(first
          ? ['', 'Под окном качались ветви.', 'hidden', ' Послышался шорох.', '— Кто здесь?']
          : ['', 'Открылся сад.'])
      }
    }
  })

  it('requires explicit bounded iterations before generating any credentials', async () => {
    scene(LOCK)
    for (const n of [undefined, 0, -1, 1.5, MAX_LOCK_ITERATIONS + 1]) {
      await expect(buildTestChannel(root, book, 'web', false, n)).rejects.toThrow('iterations')
    }
    for (const flags of [[], ['--lock-iterations=1e2'], ['--lock-iterations=1', '--lock-iterations=1']]) {
      const result = run(...flags)
      expect(result.status).toBe(1)
      expect(result.stdout + result.stderr).not.toContain('сирень')
    }
    expect(existsSync(join(root, 'keys'))).toBe(false)
  })

  it('rejects invalid parameters, unsupported containers and layers before writing', async () => {
    for (const source of [
      LOCK.replace('id=lilac', 'id=lilac id=other'), LOCK.replace('id=lilac', 'id=../lilac'),
      LOCK.replace('hint=', 'extra='), LOCK.replace('сирень|', '|'), LOCK.replace('сирень|', '!!!|'),
      LOCK.replace('"сирень|куст сирени"', 'сирень'), LOCK.replace(' ^l002', ''),
      `::lock{${PARAMS}}\n::end`, `::core\n${LOCK}\n::end`, `::lock{${PARAMS}}\n${LOCK}\n::end`,
      `::lock{${PARAMS}}\n{if time.night: Только ночью.} ^n123\n::end`,
    ]) {
      scene(source)
      await expect(buildTestChannel(root, book, 'web', false, 1)).rejects.toThrow()
    }
    scene(LOCK)
    for (const operation of ['::remove ^l001', '::remove ^l002', `::after ^f001\n${LOCK}`]) {
      writeFileSync(join(chapter, 'extra.notes.bmd'), `::layer{when=card.notes}\n${operation}\n`)
      await expect(buildTestChannel(root, book, 'web', false, 1)).rejects.toThrow()
    }
    expect(existsSync(join(root, 'keys'))).toBe(false)
    expect(existsSync(join(root, 'dist'))).toBe(false)
  })

  it('rejects repeated lock ids across chapters', async () => {
    scene(LOCK)
    secondChapter(`::lock{${PARAMS}}\nОткрылся сад. ^l003\n::end`)
    await expect(buildTestChannel(root, book, 'web', false, 1)).rejects.toThrow('Duplicate lock id')
    expect(existsSync(join(root, 'keys'))).toBe(false)
  })
})
