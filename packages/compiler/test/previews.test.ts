import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { SOURCE_FORMAT } from '@gbe/format'
import type { DeckSource } from '@gbe/format'
import { formatCardCostReport, loadBook, validateCardPreviews } from '../src/index.ts'

const tempDirs: string[] = []

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'gbe-previews-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true })
  }
})

function makeDeck(previewPath: string): DeckSource {
  return {
    format: SOURCE_FORMAT,
    availableByPart: { '01': 1 },
    cards: [
      {
        id: 'sample',
        group: 'text',
        affectsText: true,
        unlockPart: 1,
        excludes: [],
        title: { ru: 'Проба' },
        blurb: { ru: 'Описание' },
        preview: previewPath,
        presentationClass: null,
        audioBus: null,
      },
    ],
  }
}

describe('validateCardPreviews', () => {
  it('validates all 16 real neutral Russian previews in book/', () => {
    const bookRoot = resolve('book')
    const loaded = loadBook(bookRoot)
    expect(loaded.errors).toEqual([])
    expect(loaded.deck).not.toBeNull()
    expect(loaded.deck?.cards).toHaveLength(16)

    const result = validateCardPreviews(bookRoot, loaded.deck!)
    expect(result.errors).toEqual([])
    expect(result.previews.size).toBe(16)
    for (const card of loaded.deck!.cards) {
      const text = result.previews.get(card.id)
      expect(text, `missing preview text for ${card.id}`).toBeTruthy()
      expect(text).not.toContain('{')
      expect(text).not.toContain('}')
    }
  })

  it('rejects missing files, path traversal, and absolute paths', () => {
    const root = makeTempDir()
    const missing = validateCardPreviews(root, makeDeck('previews/missing.bmd'))
    expect(missing.errors[0]?.code).toBe('missing-preview')

    const traversal = validateCardPreviews(root, makeDeck('../secret.bmd'))
    expect(traversal.errors[0]?.code).toBe('invalid-path')

    const absPath = validateCardPreviews(root, makeDeck(resolve(root, 'a.bmd')))
    expect(absPath.errors[0]?.code).toBe('invalid-path')
  })

  it('rejects literal braces, parse errors, and punctuation errors with line/col', () => {
    const root = makeTempDir()
    mkdirSync(join(root, 'previews'), { recursive: true })

    writeFileSync(join(root, 'previews', 'brace.bmd'), 'Текст с {скобкой}.\n', 'utf8')
    const braceRes = validateCardPreviews(root, makeDeck('previews/brace.bmd'))
    expect(braceRes.errors.some((e) => e.code === 'literal-brace' && e.pos.line === 1)).toBe(true)

    writeFileSync(join(root, 'previews', 'punct.bmd'), 'Слово , потом ещё слово.\n', 'utf8')
    const punctRes = validateCardPreviews(root, makeDeck('previews/punct.bmd'))
    expect(punctRes.errors.some((e) => e.code === 'punctuation-error' && e.pos.line === 1)).toBe(true)

    writeFileSync(join(root, 'previews', 'syntax.bmd'), '::core\nТекст.\n', 'utf8')
    const syntaxRes = validateCardPreviews(root, makeDeck('previews/syntax.bmd'))
    expect(syntaxRes.errors.some((e) => e.code === 'parse-error')).toBe(true)
  })
})

describe('formatCardCostReport', () => {
  it('formats added/removed/net words and flags cards without chapter material', () => {
    const text = formatCardCostReport(
      [
        { cardId: 'alpha', addedWords: 12, removedWords: 2, netWords: 10, covered: true },
        { cardId: 'beta', addedWords: 0, removedWords: 0, netWords: 0, covered: false },
      ],
      { alpha: ['ch01', 'ch02'], beta: [] },
    )
    expect(text).toContain('alpha: +12 / -2 (net +10) [covered] | chapters: ch01, ch02')
    expect(text).toContain('beta: +0 / -0 (net 0) [no material in this chapter] | chapters: none')
  })
})
