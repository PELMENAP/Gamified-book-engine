import { closeSync, lstatSync, mkdirSync, openSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import {
  activationFilename, deriveWrapKey, encryptPack, generateActivationCode, wrapActivationKey,
} from '@gbe/crypto'
import { loadBook } from './book-loader.ts'
import { verifyTestWebBuild } from './encrypt.ts'
import { testKeyDirectory } from './test-keys.ts'

const MAX_BATCH_SIZE = 1000

function writeBatch(directory: string, files: Map<string, Uint8Array>): void {
  const previous = lstatSync(directory, { throwIfNoEntry: false })
  if (previous && !previous.isDirectory()) throw new Error('Invalid activation directory')
  for (const path of files.keys()) {
    if (lstatSync(path, { throwIfNoEntry: false })) throw new Error('Existing batch file')
  }
  const created: string[] = []
  if (!previous) mkdirSync(directory)
  try {
    for (const [path, bytes] of files) {
      const fd = openSync(path, 'wx', dirname(path) === directory ? 0o644 : 0o600)
      created.push(path)
      try {
        writeFileSync(fd, bytes)
      } finally {
        closeSync(fd)
      }
    }
  } catch (error) {
    for (const path of created) unlinkSync(path)
    if (!previous) rmdirSync(directory)
    throw error
  }
}

export async function issueTestCodes(root: string, bookDir: string, count: number) {
  if (!Number.isInteger(count) || count < 1 || count > MAX_BATCH_SIZE) throw new Error('Invalid batch size')
  const { book, errors } = loadBook(bookDir)
  if (!book || errors.length) throw new Error('Invalid book')
  const { id, contentVersion } = book
  const { dir, master, ek } = await verifyTestWebBuild(root, id, contentVersion)
  const directory = join(dir, 'v')
  const codes: string[] = []
  const files = new Map<string, Uint8Array>()
  for (let i = 0; i < count; i++) {
    const code = generateActivationCode()
    const file = join(directory, await activationFilename(code))
    if (files.has(file)) throw new Error('Duplicate activation')
    files.set(file, await wrapActivationKey(code, id, ek))
    codes.push(code)
  }
  const batch = crypto.randomUUID()
  const sales = new TextEncoder().encode(`${codes.join('\n')}\n`)
  const ledger = await encryptPack(sales, {
    cek: await deriveWrapKey(master, id, 'activation-ledger'),
    chunkId: `activation-ledger:${batch}`,
    contentVersion,
  })
  const author = testKeyDirectory(root, false)
  const ledgerPath = join(author, `${batch}.test.ledger.bin`)
  const salesPath = join(author, `${batch}.test.sales.txt`)
  files.set(ledgerPath, ledger)
  files.set(salesPath, sales)
  writeBatch(directory, files)
  return { sales: relative(root, salesPath), ledger: relative(root, ledgerPath) }
}

export interface TestAccess {
  code: string
  file: string
  bytes: Uint8Array
}

export async function createTestAccess(root: string, bookId: string, contentVersion: number): Promise<TestAccess> {
  const { ek } = await verifyTestWebBuild(root, bookId, contentVersion)
  const code = generateActivationCode()
  return { code, file: await activationFilename(code), bytes: await wrapActivationKey(code, bookId, ek) }
}

export async function runCodesCli(argv: readonly string[]): Promise<number> {
  let bookDir: string | undefined
  let count: number | undefined
  let testKeys = false
  try {
    for (const arg of argv) {
      if (arg === '--test-keys' && !testKeys) testKeys = true
      else if (arg.startsWith('--book=') && bookDir === undefined) bookDir = arg.slice('--book='.length)
      else if (/^--count=[1-9][0-9]*$/.test(arg) && count === undefined) count = Number(arg.slice('--count='.length))
      else throw new Error('Unexpected option')
    }
    if (!testKeys || count === undefined || bookDir === '') throw new Error('Missing option')
    const { sales, ledger } = await issueTestCodes(process.cwd(), bookDir ?? 'book', count)
    process.stdout.write(`Created ${count} test codes. Sales export: ${sales}\nEncrypted ledger: ${ledger}\n`)
    return 0
  } catch {
    process.stderr.write(
      `book codes: requires --count=1..${MAX_BATCH_SIZE}, --test-keys and a matching encrypted web build.\n`,
    )
    return 1
  }
}
