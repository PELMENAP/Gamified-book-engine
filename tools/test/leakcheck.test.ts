import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fixtureFragments, fragmentsOf, scanDirectory, scanStorage } from '../leakcheck.ts'
import { collectStorage } from '../lib/reader-storage.ts'
import { rel } from '../lib/repo.ts'

const marker = 'Это синтетическая строка для проверки утечки'

describe('leakcheck fragments', () => {
  it('drops markup and ids and keeps long phrases', () => {
    const f = fragmentsOf('Люкс оплачивает дождь до вечера над балконом.{+expanded: Соседнее небо выглажено, без единой складки.} ^a7f3')
    expect(f).toContain('Люкс оплачивает дождь до вечера над балконом')
    expect(f).toContain('Соседнее небо выглажено, без единой складки')
    expect(f.join(' ')).not.toContain('^a7f3')
  })

  it('ignores short phrases', () => {
    expect(fragmentsOf('Мне хватит.')).toEqual([])
  })

  it('skips the name of a statistic and keeps the words around it', () => {
    const f = fragmentsOf('Абзацев, открытых снова: {stat.memory.revisits}, и это много', 8)
    expect(f.join(' ')).not.toContain('revisits')
    expect(f).toContain('Абзацев, открытых снова:')
  })
})

describe('encrypted fixture checks', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'gbe-leakcheck-'))
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('requires actual text fragments even when source names are available', () => {
    writeFileSync(join(dir, 'source.bmd'), '::core\nДа. ^a111\n::end')
    expect(() => fixtureFragments(rel(dir))).toThrow('No fixture text fragments')
    writeFileSync(join(dir, 'source.bmd'), '{+detail: Небольшая фраза.} ^a111')
    expect(fixtureFragments(rel(dir))).toEqual(['Небольшая фраза'])
  })

  it('requires a nonempty manifest and encrypted pack', () => {
    const check = () => scanDirectory(dir, [marker], true)
    expect(check().errors).toContain('Empty output directory')
    writeFileSync(join(dir, 'manifest.json'), '{}')
    writeFileSync(join(dir, 'keyring.bin'), 'data')
    const pack = join(dir, 'a'.repeat(26) + '.bin')
    writeFileSync(pack, '')
    expect(check().errors).toContain('Missing encrypted fixture manifest or pack')
    writeFileSync(pack, 'data')
    expect(check().errors).toEqual([])
    writeFileSync(pack, marker)
    expect(check().errors).toHaveLength(1)
  })

  it('requires a matching manifest in the PWA pack directory and scans the shell too', () => {
    mkdirSync(join(dir, 'packs'))
    writeFileSync(join(dir, 'manifest.json'), '{}')
    writeFileSync(join(dir, 'packs', 'a'.repeat(26) + '.bin'), 'data')
    expect(scanDirectory(dir, [marker], true).errors).toContain('Missing encrypted fixture manifest or pack')
    writeFileSync(join(dir, 'packs', 'manifest.json'), '{}')
    expect(scanDirectory(dir, [marker], true).errors).toEqual([])
    writeFileSync(join(dir, 'sw.js'), marker)
    expect(scanDirectory(dir, [marker], true).errors).toEqual([expect.stringContaining('Plaintext in output')])
  })

  it('scans all channel trees and gzip without logging text or names', () => {
    mkdirSync(join(dir, 'ios'))
    mkdirSync(join(dir, 'android'))
    writeFileSync(join(dir, 'ios', 'sensitive'), marker)
    writeFileSync(join(dir, 'android', 'sensitive.gz'), gzipSync(marker))
    const result = scanDirectory(dir, [marker], false)
    expect(result.scanned).toBe(2)
    expect(result.errors).toHaveLength(2)
    expect(result.errors.join()).not.toContain(marker)
    expect(result.errors.join()).not.toContain('sensitive')
  })
})

describe('reader storage', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('rejects storage with no reading position and scans all stores and cache bodies', async () => {
    const factory = new IDBFactory()
    vi.stubGlobal('indexedDB', factory)
    const cache = {
      keys: async () => [new Request('https://example.invalid/pack')],
      matchAll: async () => [new Response(marker)],
    }
    vi.stubGlobal('caches', { keys: async () => ['test'], open: async () => cache })
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open('gbe-reader')
      request.onupgradeneeded = () => {
        request.result.createObjectStore('saves').put({ position: null }, 'save')
        request.result.createObjectStore('other').put({ bytes: new TextEncoder().encode(marker) }, 'other')
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    try {
      const storage = await collectStorage()
      expect(storage.responses).toBe(1)
      expect(scanStorage(storage, [marker])).toEqual([
        'No reader save with a reading position',
        'Plaintext in IndexedDB',
        'Plaintext in Cache Storage',
      ])
      const tx = db.transaction(['saves', 'other'], 'readwrite')
      tx.objectStore('other').clear()
      tx.objectStore('saves').put({ position: { block: 'a111' } }, 'save')
      const saved = await collectStorage()
      expect(saved.saves).toBe(1)
      expect(scanStorage(saved, [marker])).toEqual(['Plaintext in Cache Storage'])
      expect(scanStorage(saved, ['clean'])).toEqual([])
      db.transaction('saves', 'readwrite').objectStore('saves').put({ position: { block: 'a111' }, text: marker }, 'save')
      expect(scanStorage(await collectStorage(), [marker])).toContain('Plaintext in IndexedDB')
    } finally {
      db.close()
    }
  })
})
