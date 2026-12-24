import { spawnSync } from 'node:child_process'
import {
  existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  activationFilename, decodeKeyringWithKey, decryptPack, deriveChunkIdHash, deriveWrapKey,
  normalizeActivationCode, unwrapActivationKey,
} from '@gbe/crypto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createTestAccess, issueTestCodes } from '../src/codes.ts'
import { buildTestChannel } from '../src/encrypt.ts'
import { loadExistingTestKeys } from '../src/test-keys.ts'

const CLI = join(import.meta.dirname, '..', 'src', 'cli.ts')
const CLI_TEST_TIMEOUT_MS = 15_000
const BOOK = join(import.meta.dirname, 'fixtures')
const BOOK_ID = 'smoke-fixture'
let root: string
let web: string
let author: string
let activations: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'gbe-codes-'))
  author = join(root, 'keys', 'gbe-test')
  web = join(root, 'dist', 'web')
  activations = join(web, 'v')
})

afterEach(() => rmSync(root, { recursive: true, force: true }))

function run(...flags: string[]) {
  return spawnSync(process.execPath, [CLI, 'codes', `--book=${BOOK}`, ...flags], { cwd: root, encoding: 'utf8' })
}

describe('test access for a store', () => {
  it('opens the edition and leaves no files behind', async () => {
    await buildTestChannel(root, BOOK, 'web', false)
    const listed = () => readdirSync(root, { recursive: true }).sort()
    const before = listed()
    const access = await createTestAccess(root, BOOK_ID, 1)
    expect(listed()).toEqual(before)
    expect(access.file).toBe(await activationFilename(access.code))
    expect(await unwrapActivationKey(access.code, BOOK_ID, access.bytes)).not.toBeNull()
    expect(await unwrapActivationKey(access.code, 'other-book', access.bytes)).toBeNull()
    await expect(createTestAccess(root, BOOK_ID, 2)).rejects.toThrow('Missing matching web build')
  })
})

describe('author activation batches', () => {
  it('exports grouped codes, recoverable encrypted ledger and independent static activation files', async () => {
    await buildTestChannel(root, BOOK, 'web', false)
    const result = run('--count=2', '--test-keys')
    expect(result.status).toBe(0)
    const sales = readdirSync(author).find((file) => file.endsWith('.test.sales.txt'))!
    const ledger = sales.replace('.sales.txt', '.ledger.bin')
    expect(result.stdout.includes(sales) && result.stdout.includes(ledger)).toBe(true)
    const plaintext = readFileSync(join(author, sales), 'utf8')
    expect(plaintext.endsWith('\n')).toBe(true)
    const codes = plaintext.trimEnd().split('\n')
    expect(codes.length).toBe(2)
    expect(new Set(codes).size).toBe(2)
    const { master, ek } = await loadExistingTestKeys(root, BOOK_ID, 'full')
    const encrypted = readFileSync(join(author, ledger))
    const cek = await deriveWrapKey(master, BOOK_ID, 'activation-ledger')
    const recovered = await decryptPack(encrypted, { cek })
    if (!recovered.ok) throw new Error(recovered.error)
    expect(new TextDecoder().decode(recovered.plaintext) === plaintext).toBe(true)
    const batch = sales.split('.')[0]
    expect(new Uint8Array(recovered.header.chunkIdHash)).toEqual(await deriveChunkIdHash(`activation-ledger:${batch}`))
    expect((await decryptPack(encrypted, { cek: ek })).ok).toBe(false)
    if (process.platform !== 'win32') {
      for (const file of [sales, ledger]) expect(statSync(join(author, file)).mode & 0o077).toBe(0)
    }

    const deployed = readdirSync(web, { recursive: true, encoding: 'utf8' })
      .filter((name) => statSync(join(web, name)).isFile())
      .map((name) => readFileSync(join(web, name)))
    const output = Buffer.concat([Buffer.from(result.stdout + result.stderr), encrypted, ...deployed])
    expect(output.includes(Buffer.from(ek)) || output.includes(Buffer.from(master))).toBe(false)
    expect(readdirSync(activations).length).toBe(2)
    for (const code of codes) {
      expect(/^(?:[A-Z2-7]{5}-){4}[A-Z2-7]{6}$/.test(code)).toBe(true)
      expect(output.includes(code) || output.includes(normalizeActivationCode(code)!)).toBe(false)
      const name = await activationFilename(code)
      expect(name).toMatch(/^[a-f0-9]{64}\.bin$/)
      const key = await unwrapActivationKey(code, BOOK_ID, readFileSync(join(activations, name)))
      if (!key) throw new Error('Invalid issued key')
      expect(key.extractable).toBe(false)
      expect((await decodeKeyringWithKey(readFileSync(join(web, 'keyring.bin')), key)).ok).toBe(true)
    }
    const second = await issueTestCodes(root, BOOK, 1)
    expect(readFileSync(join(root, second.sales), 'utf8') === plaintext).toBe(false)
    expect(readFileSync(join(author, sales), 'utf8') === plaintext).toBe(true)
    expect(readdirSync(activations).length).toBe(3)
  })

  it('rejects invalid CLI requests without issuing codes or echoing inputs', async () => {
    await buildTestChannel(root, BOOK, 'web', false)
    for (const options of [
      ['--count=2'], ['--test-keys', '--count=0'], ['--test-keys', '--count=1001'],
      ['--test-keys', '--count=2', '--count=2'], ['--test-keys', '--count=1', '--secret=private-marker'],
    ]) {
      const result = run(...options)
      expect(result.status).toBe(1)
      expect((result.stderr + result.stdout).includes('private-marker')).toBe(false)
    }
    expect(readdirSync(author).length).toBe(1)
    expect(existsSync(activations)).toBe(false)
  }, CLI_TEST_TIMEOUT_MS)

  it('never creates credentials and rejects replaced edition keys', async () => {
    await expect(issueTestCodes(root, BOOK, 1)).rejects.toThrow()
    expect(existsSync(author)).toBe(false)
    await buildTestChannel(root, BOOK, 'web', false)
    const path = join(author, readdirSync(author)[0]!)
    const record = JSON.parse(readFileSync(path, 'utf8'))
    writeFileSync(path, JSON.stringify({ ...record, ek: record.master }))
    await expect(issueTestCodes(root, BOOK, 1)).rejects.toThrow()
    rmSync(path)
    await expect(issueTestCodes(root, BOOK, 1)).rejects.toThrow()
    expect(readdirSync(author).length).toBe(0)
    expect(existsSync(activations)).toBe(false)
  })

  it.each(['manifest.json', 'keyring.bin', 'channel.json'])('fails closed on tampered %s', async (file) => {
    await buildTestChannel(root, BOOK, 'web', false)
    const path = join(web, file)
    const bytes = readFileSync(path)
    if (file === 'manifest.json') {
      const envelope = JSON.parse(bytes.toString())
      writeFileSync(path, JSON.stringify({ ...envelope, manifest: envelope.manifest + ' ' }))
    } else writeFileSync(path, Buffer.alloc(bytes.length))
    await expect(issueTestCodes(root, BOOK, 1)).rejects.toThrow()
    expect(readdirSync(author).length).toBe(1)
    expect(existsSync(activations)).toBe(false)
  })

  it('rejects a linked activation directory', async () => {
    await buildTestChannel(root, BOOK, 'web', false)
    symlinkSync(author, activations, 'junction')
    await expect(issueTestCodes(root, BOOK, 1)).rejects.toThrow()
    expect(readdirSync(author).length).toBe(1)
  })
})
