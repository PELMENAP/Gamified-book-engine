import { IDBFactory } from 'fake-indexeddb'
import { SAVE_SCHEMA_VERSION, SEASON_AUTUMN, SEASON_SPRING, SEASON_SUMMER, SEASON_WINTER } from '@gbe/format'
import type { SaveFile } from '@gbe/format'
import { describe, expect, it } from 'vitest'
import {
  buildSaveExport,
  createIndexedDbStorage,
  createSaveExportFilename,
  createWebClock,
  createWebShare,
  DEFAULT_EXPORT_INTERVAL_MS,
  exportSaveJson,
  importSaveJson,
  shouldPromptSaveExport,
} from '../src/index.ts'

function sampleSave(bookId = 'test-book'): SaveFile {
  return {
    schemaVersion: SAVE_SCHEMA_VERSION,
    bookId,
    contentVersion: 1,
    runN: 1,
    cardsByPart: { '01': ['card-a'] },
    laws: { axis: 'alpha' },
    facts: { door: 'open' },
    position: { block: 'a001', offset: 4 },
    highlights: [{ block: 'a001', start: 0, end: 3 }],
    locks: [{ lock: 'l1', wrappedCek: 'AAAA' }],
    chapters: [
      {
        chapter: 'ch01',
        contentVersion: 1,
        blocks: ['a001'],
        dwellMs: 'AAAAAA==',
        visits: 'AQ==',
        flags: 'AQ==',
        decayStage: 'AA==',
      },
    ],
    settings: {
      pacing: 'authored', layout: 'pages',
      fontScale: 1,
      lineHeight: 1.5,
      font: 'default',
      theme: 'system',
      contrast: 'normal',
      sound: true,
      log: true,
      locale: 'ru',
    },
    lastOpenedAt: 123_456,
  }
}

describe('createIndexedDbStorage', () => {
  it('writes, loads, overwrites, clears log atomically and deletes saves', async () => {
    const idb = new IDBFactory()
    const storage = createIndexedDbStorage({ dbName: 'test-gbe', indexedDB: idb })

    expect(await storage.loadSave('test-book')).toBeNull()

    const save = sampleSave()
    await storage.writeSave(save)
    expect(await storage.loadSave('test-book')).toEqual(save)

    const updated: SaveFile = { ...save, runN: 2 }
    await storage.writeSave(updated)
    expect((await storage.loadSave('test-book'))?.runN).toBe(2)

    await storage.deleteLog('test-book')
    const afterDeleteLog = await storage.loadSave('test-book')
    expect(afterDeleteLog?.chapters).toEqual([])
    expect(afterDeleteLog?.highlights).toEqual([])
    expect(afterDeleteLog?.lastOpenedAt).toBe(0)
    expect(afterDeleteLog?.settings).toEqual(save.settings)
    expect(afterDeleteLog?.locks).toEqual(save.locks)

    await storage.deleteSave('test-book')
    expect(await storage.loadSave('test-book')).toBeNull()
  })

  it('handles requestPersistence and estimate for supported and unsupported environments', async () => {
    const idb = new IDBFactory()
    const unsupported = createIndexedDbStorage({ dbName: 'test-unsup', indexedDB: idb, navigator: {} })
    expect(await unsupported.requestPersistence()).toEqual({ persisted: false, supported: false })
    expect(await unsupported.estimate?.()).toBeNull()

    const supported = createIndexedDbStorage({
      dbName: 'test-sup',
      indexedDB: idb,
      navigator: {
        storage: {
          persist: async () => true,
          estimate: async () => ({ usage: 1024, quota: 4096 }),
        },
      },
    })
    expect(await supported.requestPersistence()).toEqual({ persisted: true, supported: true })
    expect(await supported.estimate?.()).toEqual({ usage: 1024, quota: 4096 })
  })
})

describe('createWebClock', () => {
  it('maps night threshold (22:00..05:59) and all four seasons', () => {
    const at = (year: number, month: number, day: number, hour: number, minute: number) =>
      createWebClock({ now: () => new Date(year, month, day, hour, minute) }).getTimeState()

    expect(at(2026, 0, 10, 22, 0)).toEqual({ night: true, season: SEASON_WINTER })
    expect(at(2026, 0, 10, 2, 0)).toEqual({ night: true, season: SEASON_WINTER })
    expect(at(2026, 0, 10, 5, 59)).toEqual({ night: true, season: SEASON_WINTER })
    expect(at(2026, 3, 10, 6, 0)).toEqual({ night: false, season: SEASON_SPRING })
    expect(at(2026, 6, 10, 12, 0)).toEqual({ night: false, season: SEASON_SUMMER })
    expect(at(2026, 9, 10, 21, 59)).toEqual({ night: false, season: SEASON_AUTUMN })
  })
})

describe('createWebShare', () => {
  it('handles shared, AbortError cancelled, unavailable and clipboard copyText', async () => {
    let copied = ''
    const ok = createWebShare({
      navigator: {
        share: async () => undefined,
        clipboard: {
          writeText: async (text) => {
            copied = text
          },
        },
      },
    })
    expect(ok.canShare()).toBe(true)
    expect(await ok.shareText({ text: 'code', title: 't' })).toBe('shared')
    expect(await ok.copyText('trace-123')).toBe(true)
    expect(copied).toBe('trace-123')

    const cancelled = createWebShare({
      navigator: {
        share: async () => {
          const err = new Error('aborted')
          err.name = 'AbortError'
          throw err
        },
      },
    })
    expect(await cancelled.shareText({ text: 'code' })).toBe('cancelled')

    const unavailable = createWebShare({ navigator: {} })
    expect(unavailable.canShare()).toBe(false)
    expect(await unavailable.shareText({ text: 'code' })).toBe('unavailable')
    expect(await unavailable.copyText('code')).toBe(false)
  })
})

describe('save export and import helpers', () => {
  it('round-trips export/import and sanitizes export filename', () => {
    const save = sampleSave('../My Book/2026!!')
    const nowMs = Date.UTC(2026, 11, 19, 12, 0, 0)
    const exported = buildSaveExport(save, nowMs)
    expect(exported.filename).toBe('gbe-save-My-Book-2026-2026-12-19.json')
    expect(createSaveExportFilename('///', nowMs)).toBe('gbe-save-book-2026-12-19.json')
    expect(exportSaveJson(save).endsWith('\n')).toBe(true)

    const imported = importSaveJson(exported.content, {
      validate: (parsed) => ({ save: parsed as SaveFile, errors: [] }),
    })
    expect(imported.errors).toEqual([])
    expect(imported.save).toEqual(save)
  })

  it('fails closed on empty, oversize, corrupt JSON and validator rejection', () => {
    const pass = (parsed: unknown) => ({ save: parsed as SaveFile, errors: [] })
    expect(importSaveJson('   ', { validate: pass }).save).toBeNull()
    expect(importSaveJson('{"a":"привет"}', { maxBytes: 8, validate: pass }).errors[0]).toMatch(/exceeds limit/)
    expect(importSaveJson('{bad', { validate: pass }).errors[0]).toMatch(/not valid JSON/)
    expect(
      importSaveJson('{}', {
        validate: () => ({ save: null, errors: ['bad schema'] }),
      }),
    ).toEqual({ save: null, errors: ['bad schema'] })
  })

  it('checks save export reminder interval', () => {
    expect(shouldPromptSaveExport(null, 0)).toBe(false)
    expect(shouldPromptSaveExport(null, 1000)).toBe(true)
    expect(shouldPromptSaveExport(1000, 1000 + DEFAULT_EXPORT_INTERVAL_MS - 1)).toBe(false)
    expect(shouldPromptSaveExport(1000, 1000 + DEFAULT_EXPORT_INTERVAL_MS)).toBe(true)
  })
})
