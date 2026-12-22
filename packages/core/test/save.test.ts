import { LOG_FLAG_COPY, LOG_FLAG_HIGHLIGHT, LOG_FLAG_SEEN, SAVE_SCHEMA_VERSION } from '@gbe/format'
import type { ChapterLog } from '@gbe/format'
import { describe, expect, it } from 'vitest'
import {
  createInitialSave,
  decodeBase64,
  decodeChapterLog,
  encodeBase64,
  encodeChapterLog,
  migrateSave,
  remapChapterLog,
} from '../src/index.ts'

describe('base64 and ChapterLogRecord codec', () => {
  it('round-trips arbitrary byte arrays and rejects corrupt base64', () => {
    const samples = [
      new Uint8Array(0),
      new Uint8Array([0]),
      new Uint8Array([1, 2]),
      new Uint8Array([0, 255, 128, 64, 32]),
    ]
    for (const sample of samples) {
      const encoded = encodeBase64(sample)
      expect(decodeBase64(encoded)).toEqual(sample)
    }
    expect(decodeBase64('abc')).toBeNull()
    expect(decodeBase64('ab==')).not.toBeNull()
    expect(decodeBase64('a=b=')).toBeNull()
    expect(decodeBase64('***!')).toBeNull()
  })

  it('round-trips ChapterLogRecord with little-endian Uint32Array values > 255', () => {
    const blocks = ['a001', 'a002', 'a003']
    const log: ChapterLog = {
      dwellMs: new Uint32Array([0, 123_456, 0x1234_5678]),
      visits: new Uint8Array([1, 5, 255]),
      flags: new Uint8Array([LOG_FLAG_SEEN, LOG_FLAG_SEEN | LOG_FLAG_HIGHLIGHT, LOG_FLAG_COPY]),
      decayStage: new Uint8Array([0, 2, 1]),
    }
    const record = encodeChapterLog('ch01', 1, blocks, log)
    const decoded = decodeChapterLog(record, 3)
    expect(decoded.error).toBeNull()
    expect(decoded.log).toEqual(log)

    expect(decodeChapterLog(record, 2).log).toBeNull()
    expect(decodeChapterLog({ ...record, dwellMs: encodeBase64(new Uint8Array(4)) }).log).toBeNull()
    expect(decodeChapterLog({ ...record, visits: '!' }).log).toBeNull()
    expect(decodeChapterLog({ ...record, blocks: ['BAD', 'a002', 'a003'] }).log).toBeNull()
  })

  it('remaps ChapterLogRecord across content updates and drops tombstoned IDs', () => {
    const record = encodeChapterLog('ch01', 1, ['a001', 'a002', 'a003'], {
      dwellMs: new Uint32Array([1000, 2000, 3000]),
      visits: new Uint8Array([1, 2, 3]),
      flags: new Uint8Array([LOG_FLAG_SEEN, LOG_FLAG_HIGHLIGHT, LOG_FLAG_COPY]),
      decayStage: new Uint8Array([1, 2, 3]),
    })
    const remapped = remapChapterLog(record, ['a003', 'a004', 'a002', 'a001'], ['a002'])
    expect(remapped.error).toBeNull()
    expect(remapped.record?.blocks).toEqual(['a003', 'a004', 'a001'])

    const decoded = decodeChapterLog(remapped.record!)
    expect(Array.from(decoded.log!.dwellMs)).toEqual([3000, 0, 1000])
    expect(Array.from(decoded.log!.visits)).toEqual([3, 0, 1])
    expect(Array.from(decoded.log!.flags)).toEqual([LOG_FLAG_COPY, 0, LOG_FLAG_SEEN])
    expect(Array.from(decoded.log!.decayStage)).toEqual([3, 0, 1])
  })
})

describe('save validation and step-by-step migration', () => {
  it('migrates a legacy v1 save fixture adding settings.locale', () => {
    const legacyV1 = {
      schemaVersion: 1,
      bookId: 'demo-book',
      contentVersion: 1,
      runN: 2,
      cardsByPart: { '01': ['thoughts'] },
      laws: { mind: 'goal' },
      facts: { door: 'open' },
      position: { block: 'a001', offset: 12 },
      highlights: [{ block: 'a001', start: 0, end: 5 }],
      locks: [{ lock: 'lock1', wrappedCek: 'AAAA' }],
      chapters: [
        encodeChapterLog('ch01', 1, ['a001'], {
          dwellMs: new Uint32Array([500]),
          visits: new Uint8Array([1]),
          flags: new Uint8Array([LOG_FLAG_SEEN]),
          decayStage: new Uint8Array([1]),
        }),
      ],
      settings: {
        pacing: 'para',
        fontScale: 1.2,
        lineHeight: 1.6,
        font: 'default',
        theme: 'dark',
        contrast: 'high',
        sound: false,
        log: true,
      },
      lastOpenedAt: 1000,
    }

    const result = migrateSave(JSON.stringify(legacyV1), { defaultLocale: 'ru', expectedBookId: 'demo-book' })
    expect(result.errors).toEqual([])
    expect(result.migratedFrom).toBe(1)
    expect(result.save?.schemaVersion).toBe(SAVE_SCHEMA_VERSION)
    expect(result.save?.settings.locale).toBe('ru')
    expect(result.save?.position).toEqual({ block: 'a001', offset: 12 })
  })

  it('gives a v2 save the page layout and rejects an unknown one', () => {
    const { settings, ...base } = createInitialSave('demo-book', 1, 'ru')
    const { layout, ...older } = settings
    expect(layout).toBe('pages')
    const migrated = migrateSave({ ...base, settings: older, schemaVersion: 2 }, { defaultLocale: 'ru' })
    expect(migrated.migratedFrom).toBe(2)
    expect(migrated.save?.settings.layout).toBe('pages')
    const wrong = migrateSave({ ...base, settings: { ...settings, layout: 'columns' } }, { defaultLocale: 'ru' })
    expect(wrong.save).toBeNull()
  })

  it('round-trips a current save without migration', () => {
    const initial = createInitialSave('demo-book', 1, 'ru')
    const result = migrateSave(JSON.stringify(initial), { defaultLocale: 'en', expectedBookId: 'demo-book' })
    expect(result.errors).toEqual([])
    expect(result.migratedFrom).toBeNull()
    expect(result.save).toEqual(initial)
  })

  it('rejects future schema versions and corrupt inputs without throwing', () => {
    const base = createInitialSave('demo-book', 1, 'ru')

    expect(migrateSave({ ...base, schemaVersion: SAVE_SCHEMA_VERSION + 1 }, { defaultLocale: 'ru' }).errors[0]?.code).toBe(
      'unsupported-version',
    )
    expect(migrateSave(null, { defaultLocale: 'ru' }).errors[0]?.code).toBe('invalid-json-shape')
    expect(migrateSave([], { defaultLocale: 'ru' }).errors[0]?.code).toBe('invalid-json-shape')
    expect(migrateSave('{bad json', { defaultLocale: 'ru' }).errors[0]?.code).toBe('invalid-json-shape')
    expect(migrateSave(JSON.stringify(base), { defaultLocale: 'ru', maxBytes: 10 }).errors[0]?.code).toBe(
      'invalid-json-shape',
    )
    expect(
      migrateSave(base, { defaultLocale: 'ru', expectedBookId: 'other-book' }).errors.some((e) => e.code === 'book-mismatch'),
    ).toBe(true)
    expect(migrateSave({ ...base, runN: -1 }, { defaultLocale: 'ru' }).errors.some((e) => e.path === 'runN')).toBe(true)
    expect(
      migrateSave({ ...base, highlights: [{ block: 'a001', start: 5, end: 2 }] }, { defaultLocale: 'ru' }).errors.some(
        (e) => e.path === 'highlights[0]',
      ),
    ).toBe(true)
    expect(
      migrateSave(
        {
          ...base,
          chapters: [
            {
              chapter: 'ch01',
              contentVersion: 1,
              blocks: ['a001'],
              dwellMs: 'AA==',
              visits: 'AA==',
              flags: 'AA==',
              decayStage: 'AA==',
            },
          ],
        },
        { defaultLocale: 'ru' },
      ).errors.some((e) => e.code === 'corrupt-log'),
    ).toBe(true)
    expect(
      migrateSave(
        {
          ...base,
          settings: {
            ...base.settings,
            pacing: 'fast',
            theme: 'neon',
            contrast: 'ultra',
          },
        },
        { defaultLocale: 'ru' },
      ).errors.map((e) => e.path),
    ).toEqual(['settings.pacing', 'settings.theme', 'settings.contrast'])
  })
})
