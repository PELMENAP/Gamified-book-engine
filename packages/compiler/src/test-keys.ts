import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ChannelConfig } from '@gbe/format'
import {
  exportSigningPublicKeyJwk, fromHex, importSigningPublicKeyJwk, KEY_SIZE_BYTES, sha256Hex,
  toArrayBufferBytes, toHex,
} from '@gbe/crypto'

const SIGNING_ALGORITHM = { name: 'ECDSA', namedCurve: 'P-256' }
const MAX_KEY_FILE_BYTES = 4096
type Edition = ChannelConfig['edition']

export function testKeyDirectory(root: string, create: boolean): string {
  let directory = root
  for (const name of ['keys', 'gbe-test']) {
    directory = join(directory, name)
    if (create && !lstatSync(directory, { throwIfNoEntry: false })) mkdirSync(directory, { mode: 0o700 })
    if (!lstatSync(directory).isDirectory()) throw new Error('Invalid test key directory')
  }
  return directory
}

function readSecret(value: unknown): Uint8Array<ArrayBuffer> {
  if (typeof value !== 'string' || value.length !== KEY_SIZE_BYTES * 2) throw new Error('Invalid test key')
  return toArrayBufferBytes(fromHex(value))
}

async function openTestKeys(root: string, bookId: string, edition: Edition, create: boolean) {
  const directory = testKeyDirectory(root, create)
  const scope = await sha256Hex(new TextEncoder().encode(JSON.stringify([bookId, edition])))
  const path = join(directory, `${scope}.test.json`)
  const previous = lstatSync(path, { throwIfNoEntry: false })
  if (previous === undefined && create) {
    const pair = await crypto.subtle.generateKey(SIGNING_ALGORITHM, true, ['sign', 'verify'])
    const record = {
      scope,
      master: toHex(crypto.getRandomValues(new Uint8Array(KEY_SIZE_BYTES))),
      ek: toHex(crypto.getRandomValues(new Uint8Array(KEY_SIZE_BYTES))),
      signing: await crypto.subtle.exportKey('jwk', pair.privateKey),
    }
    writeFileSync(path, JSON.stringify(record), { mode: 0o600, flag: 'wx' })
    process.stderr.write('Created local test keys. Losing MASTER makes compatible updates impossible.\n')
  } else if (!previous?.isFile() || previous.nlink !== 1 || previous.size > MAX_KEY_FILE_BYTES) {
    throw new Error('Missing or invalid local test keys')
  }
  try {
    const data: unknown = JSON.parse(readFileSync(path, 'utf8'))
    if (!data || typeof data !== 'object' || !('scope' in data) || data.scope !== scope ||
        !('master' in data) || !('ek' in data) || !('signing' in data) ||
        !data.signing || typeof data.signing !== 'object') throw new Error()
    const privateKey = await crypto.subtle.importKey('jwk', data.signing, SIGNING_ALGORITHM, true, ['sign'])
    const { kty, crv, x, y } = await crypto.subtle.exportKey('jwk', privateKey)
    if (!kty || !crv || !x || !y) throw new Error()
    const publicKey = await importSigningPublicKeyJwk({ kty, crv, x, y })
    const publicJwk = await exportSigningPublicKeyJwk(publicKey)
    const keyId = `test-${await sha256Hex(new TextEncoder().encode(JSON.stringify([x, y])))}`
    return { master: readSecret(data.master), ek: readSecret(data.ek), privateKey, publicKey, publicJwk, keyId }
  } catch {
    throw new Error('Invalid local test keys')
  }
}

export async function loadExistingTestKeys(root: string, bookId: string, edition: Edition) {
  const { master, ek, publicKey, keyId } = await openTestKeys(root, bookId, edition, false)
  return { master, ek, publicKey, keyId }
}

export async function loadOrCreateTestKeys(root: string, bookId: string, edition: Edition) {
  return openTestKeys(root, bookId, edition, true)
}
