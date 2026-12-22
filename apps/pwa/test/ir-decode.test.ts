import { describe, expect, it } from 'vitest'
import { IR_FORMAT, MANIFEST_FORMAT, OP_TRUE } from '@gbe/format'
import { DISCLOSURE_TEXT, PRIVACY_TEXT } from '../src/app.ts'
import { decodeChapterIr, decodePwaMeta } from '../src/ir-decode.ts'
import { decodeWebChapter } from '../src/web-chapter.ts'

function makeValidChapterJson(): Record<string, unknown> {
  return {
    format: IR_FORMAT,
    chapterId: 'ch01',
    contentVersion: 1,
    strings: ['neutral', 'Утро было тихим.'],
    exprs: [[OP_TRUE]],
    scenes: [
      {
        id: 's01',
        firstBlock: 0,
        blockCount: 1,
        mood: 0,
        pace: 'para',
        themes: 0,
        decay: { kind: 'none' },
      },
    ],
    blocks: [
      {
        id: 'ab12',
        index: 0,
        kind: 'p',
        core: true,
        optional: false,
        themes: 0,
        wordCount: 3,
        runs: [{ text: 1, when: 0 }],
      },
    ],
    mods: [],
    cues: [],
  }
}

function makeValidMetaJson(): Record<string, unknown> {
  return {
    bookId: 'fixture-book',
    title: 'Тестовая книга',
    contentVersion: 1,
    defaultLocale: 'ru',
    chapterId: 'ch01',
    partId: '01',
    deck: { format: 1, availableByPart: { '01': 4 }, cards: [] },
    laws: [],
    blockOrder: ['ab12'],
  }
}

function makeWebChapter(metaPatch: Record<string, unknown> = {}, chapterPatch: Record<string, unknown> = {}) {
  const encoder = new TextEncoder()
  return {
    manifest: {
      format: MANIFEST_FORMAT,
      bookId: 'fixture-book',
      contentVersion: 1,
      minRuntime: '1.0',
      packs: [],
      assets: [],
    },
    meta: encoder.encode(JSON.stringify({ ...makeValidMetaJson(), ...metaPatch })),
    chapter: encoder.encode(JSON.stringify({ ...makeValidChapterJson(), ...chapterPatch })),
  }
}

describe('pwa web chapter', () => {
  it('decodes an authenticated pair and clears temporary plaintext bytes', () => {
    const raw = makeWebChapter()
    const decoded = decodeWebChapter(raw)
    expect(decoded.meta.chapterId).toBe(decoded.chapter.chapterId)
    expect(decoded.chapter.strings[1]).toBe('Утро было тихим.')
    expect(raw.chapter.every((byte) => byte === 0)).toBe(true)
    expect(raw.meta.every((byte) => byte === 0)).toBe(true)
  })

  it('rejects mismatched books, chapters, versions and block order', () => {
    for (const raw of [
      makeWebChapter({ bookId: 'unrelated' }),
      makeWebChapter({ chapterId: 'ch02' }),
      makeWebChapter({ contentVersion: 2 }, { contentVersion: 2 }),
      makeWebChapter({}, { contentVersion: 2 }),
      makeWebChapter({ blockOrder: ['ef45'] }),
      makeWebChapter({ blockOrder: [] }),
    ]) {
      expect(() => decodeWebChapter(raw)).toThrow('invalid-chapter')
      expect(raw.chapter.every((byte) => byte === 0)).toBe(true)
      expect(raw.meta.every((byte) => byte === 0)).toBe(true)
    }
  })

  it('rejects malformed UTF-8 before parsing metadata', () => {
    const raw = makeWebChapter()
    raw.meta[raw.meta.indexOf(0xd0)] = 0xff
    expect(() => decodeWebChapter(raw)).toThrow()
    expect(raw.chapter.every((byte) => byte === 0)).toBe(true)
    expect(raw.meta.every((byte) => byte === 0)).toBe(true)
  })
})

describe('pwa ir-decode', () => {
  it('decodes a valid IR_FORMAT chapter into Int16Array expressions', () => {
    const res = decodeChapterIr(JSON.stringify(makeValidChapterJson()))
    expect(res.error).toBeNull()
    expect(res.value).not.toBeNull()
    expect(res.value?.format).toBe(IR_FORMAT)
    expect(res.value?.chapterId).toBe('ch01')
    expect(res.value?.exprs[0]).toBeInstanceOf(Int16Array)
    expect(Array.from(res.value?.exprs[0] ?? [])).toEqual([OP_TRUE])
    expect(res.value?.blocks[0]?.runs[0]?.text).toBe(1)
  })

  it('rejects wrong format, corrupt JSON, and non-object inputs without throwing', () => {
    expect(decodeChapterIr('{broken').value).toBeNull()
    expect(decodeChapterIr('[]').value).toBeNull()
    expect(decodeChapterIr('null').value).toBeNull()

    const wrongFormat = makeValidChapterJson()
    wrongFormat['format'] = IR_FORMAT + 1
    const wrongRes = decodeChapterIr(wrongFormat)
    expect(wrongRes.value).toBeNull()
    expect(wrongRes.error).toContain('unsupported IR format')
  })

  it('rejects out-of-range expression values, empty exprs, and dangling string or expr indices', () => {
    const emptyExpr = makeValidChapterJson()
    emptyExpr['exprs'] = [[]]
    expect(decodeChapterIr(emptyExpr).value).toBeNull()

    const oversizeCell = makeValidChapterJson()
    oversizeCell['exprs'] = [[40000]]
    expect(decodeChapterIr(oversizeCell).value).toBeNull()

    const floatCell = makeValidChapterJson()
    floatCell['exprs'] = [[1.5]]
    expect(decodeChapterIr(floatCell).value).toBeNull()

    const badStringRef = makeValidChapterJson()
    const blocks = badStringRef['blocks'] as Record<string, unknown>[]
    blocks[0]!['runs'] = [{ text: 99 }]
    expect(decodeChapterIr(badStringRef).value).toBeNull()

    const badExprRef = makeValidChapterJson()
    const exprBlocks = badExprRef['blocks'] as Record<string, unknown>[]
    exprBlocks[0]!['runs'] = [{ text: 1, when: 5 }]
    expect(decodeChapterIr(badExprRef).value).toBeNull()
  })

  it('rejects unknown enum values in scenes, blocks, mods, and cues', () => {
    const badPace = makeValidChapterJson()
    ;(badPace['scenes'] as Record<string, unknown>[])[0]!['pace'] = 'warp'
    expect(decodeChapterIr(badPace).value).toBeNull()

    const badKind = makeValidChapterJson()
    ;(badKind['blocks'] as Record<string, unknown>[])[0]!['kind'] = 'script'
    expect(decodeChapterIr(badKind).value).toBeNull()

    const badMod = makeValidChapterJson()
    badMod['mods'] = [{ layer: 'unknown', priority: 0, when: 0, op: 'remove', target: 'ab12' }]
    expect(decodeChapterIr(badMod).value).toBeNull()

    const badCue = makeValidChapterJson()
    badCue['cues'] = [{ kind: 'flash', block: 0, value: 0 }]
    expect(decodeChapterIr(badCue).value).toBeNull()
  })

  it('validates pwa metadata and rejects invalid shapes', () => {
    const valid = decodePwaMeta(JSON.stringify(makeValidMetaJson()))
    expect(valid.error).toBeNull()
    expect(valid.value?.bookId).toBe('fixture-book')
    expect(valid.value?.blockOrder).toEqual(['ab12'])

    expect(decodePwaMeta('{bad').value).toBeNull()
    expect(decodePwaMeta([]).value).toBeNull()

    const emptyId = makeValidMetaJson()
    emptyId['bookId'] = ''
    expect(decodePwaMeta(emptyId).value).toBeNull()

    const missingDeck = makeValidMetaJson()
    missingDeck['deck'] = {}
    expect(decodePwaMeta(missingDeck).value).toBeNull()
  })

  it('exposes non-empty Russian disclosure and privacy notices', () => {
    expect(DISCLOSURE_TEXT).toMatch(/[а-яА-ЯёЁ]/)
    expect(PRIVACY_TEXT).toMatch(/[а-яА-ЯёЁ]/)
  })
})
