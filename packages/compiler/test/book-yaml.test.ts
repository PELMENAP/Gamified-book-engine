import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  formatYamlError,
  loadBook,
  validateBookMeta,
  validateCharacter,
  validateDeck,
  validateEdition,
  validateGlossaryEntry,
  validateLaws,
  validatePart,
  validateThemes,
} from '../src/index.ts'
import type { YamlError } from '../src/index.ts'

const REPO_ROOT = join(import.meta.dirname, '..', '..', '..')
const BOOK_DIR = join(REPO_ROOT, 'book')

function expectError(
  errors: readonly YamlError[],
  expected: { code: YamlError['code']; path: string; line: number },
): YamlError {
  const match = errors.find((e) => e.code === expected.code && e.path === expected.path && e.line === expected.line)
  expect(match, `expected ${JSON.stringify(expected)} in ${JSON.stringify(errors.map(formatYamlError))}`).toBeDefined()
  expect(match?.col).toBeGreaterThan(0)
  return match!
}

function makeTempBook(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'gbe-book-yaml-'))
  for (const [rel, content] of Object.entries(files)) {
    const full = join(root, rel)
    mkdirSync(join(full, '..'), { recursive: true })
    writeFileSync(full, content, 'utf8')
  }
  return root
}

const VALID_BOOK = [
  'format: 1',
  'id: demo-book',
  'title:',
  '  ru: Демонстрационная книга',
  'author: ""',
  'defaultLocale: ru',
  'locales: [ru]',
  'contentVersion: 1',
  'parts: ["01"]',
  '',
].join('\n')

const VALID_DECK = [
  'format: 1',
  'availableByPart:',
  '  "01": 2',
  'cards:',
  '  - id: expanded',
  '    group: text',
  '    affectsText: true',
  '    unlockPart: 1',
  '    excludes: [distill]',
  '    title: { ru: "Расширенные описания" }',
  '    blurb: { ru: "Подробности сцен." }',
  '    preview: previews/expanded.bmd',
  '    presentationClass: null',
  '    audioBus: null',
  '  - id: distill',
  '    group: text',
  '    affectsText: true',
  '    unlockPart: 1',
  '    excludes: [expanded]',
  '    title: { ru: "Сжатый сюжет" }',
  '    blurb: { ru: "Короче, со сводкой." }',
  '    preview: previews/distill.bmd',
  '    presentationClass: null',
  '    audioBus: null',
  '',
].join('\n')

const VALID_LAWS = [
  'format: 1',
  'laws:',
  '  - id: mind',
  '    values: [error, goal]',
  '    title: { ru: "Разум — ошибка или цель" }',
  '',
].join('\n')

const VALID_THEMES = [
  'format: 1',
  'themes:',
  '  - id: city',
  '    title: { ru: "Город" }',
  '    sensitive: false',
  '  - id: loss',
  '    title: { ru: "Потеря" }',
  '    sensitive: true',
  '',
].join('\n')

const VALID_CHARACTER = [
  'id: lux',
  'name:',
  '  ru: Люкс',
  'font: serif-warm',
  'color: "#3b4252"',
  'lineRhythm: 1.45',
  'avatar: avatars/lux-default.png',
  'avatarByMood:',
  '  calm: avatars/lux-calm.png',
  '  tense: avatars/lux-tense.png',
  '',
].join('\n')

const VALID_GLOSSARY = [
  'word: хиус',
  'meaning: морозный ветер',
  'origin: сибирский говор',
  'forms:',
  '  nom: { word: хиус, gloss: морозный ветер }',
  '  gen: { word: хиуса, gloss: морозного ветра }',
  'stages:',
  '  - { from: ch01, show: "{gloss} ({word})" }',
  '  - { from: ch04, show: "{word} ({gloss})" }',
  '  - { from: ch07, show: "{word}" }',
  '',
].join('\n')

const VALID_PART = [
  'id: "01"',
  'title:',
  '  ru: Часть первая',
  'chapters: [ch01, ch02]',
  '',
].join('\n')

const VALID_EDITION = [
  'edition: print',
  'cards: [expanded, faces]',
  'laws:',
  '  mind: goal',
  'decay: 2',
  'time:',
  '  night: false',
  'glossaryStage: final',
  'replaceInteractive: print',
  '',
].join('\n')

describe('book YAML loaders — positive cases', () => {
  it('validates the real book/ directory with 16 cards and the mind law', () => {
    const loaded = loadBook(BOOK_DIR)
    expect(loaded.errors.map(formatYamlError)).toEqual([])
    expect(loaded.book?.id).toBe('line-of-life')
    expect(loaded.deck?.cards).toHaveLength(16)
    expect(loaded.laws?.laws.map((law) => law.id)).toEqual(['mind'])
  })

  it('validates themes, character, glossary, part and edition fixtures', () => {
    const themes = validateThemes(VALID_THEMES, 'themes.yaml', { locales: ['ru'] })
    expect(themes.errors).toEqual([])
    expect(themes.value?.themes).toHaveLength(2)

    const character = validateCharacter(VALID_CHARACTER, 'characters/lux.yaml', { locales: ['ru'], expectedId: 'lux' })
    expect(character.errors).toEqual([])
    expect(character.value?.name['ru']).toBe('Люкс')
    expect(character.value?.lineRhythm).toBe(1.45)

    const glossary = validateGlossaryEntry(VALID_GLOSSARY, 'glossary/hius.yaml')
    expect(glossary.errors).toEqual([])
    expect(glossary.value?.forms['gen']).toEqual({ word: 'хиуса', gloss: 'морозного ветра' })
    expect(glossary.value?.stages).toHaveLength(3)

    const part = validatePart(VALID_PART, 'parts/01/part.yaml', { locales: ['ru'] })
    expect(part.errors).toEqual([])
    expect(part.value?.chapters).toEqual(['ch01', 'ch02'])

    const edition = validateEdition(VALID_EDITION, 'editions/print.yaml')
    expect(edition.errors).toEqual([])
    expect(edition.value?.glossaryStage).toBe('final')

    const epub = validateEdition(VALID_EDITION.replace('edition: print', 'edition: epub').replace('glossaryStage: final', 'glossaryStage: 0'))
    expect(epub.errors).toEqual([])
    expect(epub.value?.edition).toBe('epub')
    expect(epub.value?.glossaryStage).toBe(0)
  })

  it('loads a complete temporary book directory including optional directories', () => {
    const root = makeTempBook({
      'book.yaml': VALID_BOOK,
      'deck.yaml': VALID_DECK,
      'laws.yaml': VALID_LAWS,
      'themes.yaml': VALID_THEMES,
      'characters/lux.yaml': VALID_CHARACTER,
      'glossary/hius.yaml': VALID_GLOSSARY,
      'parts/01/part.yaml': VALID_PART,
      'editions/print.yaml': VALID_EDITION,
    })
    try {
      const loaded = loadBook(root)
      expect(loaded.errors.map(formatYamlError)).toEqual([])
      expect(loaded.themes?.themes).toHaveLength(2)
      expect(loaded.characters).toHaveLength(1)
      expect(loaded.glossary).toHaveLength(1)
      expect(loaded.parts).toHaveLength(1)
      expect(loaded.editions).toHaveLength(1)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('book YAML validators — negative cases', () => {
  it('reports wrong format version with exact line', () => {
    const result = validateBookMeta(VALID_BOOK.replace('format: 1', 'format: 2'), 'book.yaml')
    const error = expectError(result.errors, { code: 'invalid-format', path: 'format', line: 1 })
    expect(formatYamlError(error)).toMatch(/^book\.yaml:1:\d+: \[invalid-format\] format: /)
  })

  it('reports malformed YAML syntax with exact line', () => {
    const broken = ['format: 1', 'title:', '  ru: [незакрытый'].join('\n')
    const result = validateBookMeta(broken, 'broken.yaml')
    expectError(result.errors, { code: 'yaml-syntax', path: '', line: 3 })
  })

  it('rejects unknown fields as typos', () => {
    const bookResult = validateBookMeta(VALID_BOOK + 'contentVersoin: 2\n', 'book.yaml')
    expectError(bookResult.errors, { code: 'unknown-field', path: 'contentVersoin', line: 10 })

    const editionResult = validateEdition(VALID_EDITION + 'extraFlag: true\n', 'editions/print.yaml')
    expectError(editionResult.errors, { code: 'unknown-field', path: 'extraFlag', line: 10 })
  })

  it('reports missing locale entry in title and blurb', () => {
    const book = VALID_BOOK.replace('locales: [ru]', 'locales: [ru, en]')
    const bookResult = validateBookMeta(book, 'book.yaml')
    expectError(bookResult.errors, { code: 'missing-locale', path: 'title.en', line: 4 })

    const deckResult = validateDeck(VALID_DECK, 'deck.yaml', { locales: ['ru', 'en'] })
    expectError(deckResult.errors, { code: 'missing-locale', path: 'cards[0].title.en', line: 10 })
    expectError(deckResult.errors, { code: 'missing-locale', path: 'cards[0].blurb.en', line: 11 })
  })

  it('reports duplicate card id, law id and theme id', () => {
    const dupDeck = VALID_DECK.replace('id: distill', 'id: expanded')
      .replace('excludes: [distill]', 'excludes: []')
      .replace('excludes: [expanded]', 'excludes: []')
    expectError(validateDeck(dupDeck, 'deck.yaml').errors, { code: 'duplicate-id', path: 'cards[1].id', line: 15 })

    const dupLaw = VALID_LAWS + ['  - id: mind', '    values: [yes, no]', '    title: { ru: "Дубль" }', ''].join('\n')
    expectError(validateLaws(dupLaw, 'laws.yaml').errors, { code: 'duplicate-id', path: 'laws[1].id', line: 6 })

    const dupTheme = VALID_THEMES + ['  - id: city', '    title: { ru: "Дубль" }', '    sensitive: false', ''].join('\n')
    expectError(validateThemes(dupTheme, 'themes.yaml').errors, { code: 'duplicate-id', path: 'themes[2].id', line: 9 })
  })

  it('reports asymmetric, self and unknown excludes with exact field path and line', () => {
    const asymmetric = VALID_DECK.replace('excludes: [expanded]', 'excludes: []')
    expectError(validateDeck(asymmetric, 'deck.yaml').errors, {
      code: 'asymmetric-exclude',
      path: 'cards[0].excludes[0]',
      line: 9,
    })

    const selfExclude = VALID_DECK.replace('excludes: [distill]', 'excludes: [expanded]')
    expectError(validateDeck(selfExclude, 'deck.yaml').errors, {
      code: 'self-exclude',
      path: 'cards[0].excludes[0]',
      line: 9,
    })

    const unknownExclude = VALID_DECK.replace('excludes: [distill]', 'excludes: [ghost]')
    expectError(validateDeck(unknownExclude, 'deck.yaml').errors, {
      code: 'missing-reference',
      path: 'cards[0].excludes[0]',
      line: 9,
    })
  })

  it('requires sense cards to define audioBus or presentationClass', () => {
    const senseCard = [
      'format: 1',
      'availableByPart:',
      '  "01": 1',
      'cards:',
      '  - id: pulse',
      '    group: sense',
      '    affectsText: false',
      '    unlockPart: 1',
      '    excludes: []',
      '    title: { ru: "Пульс" }',
      '    blurb: { ru: "Ритм." }',
      '    preview: previews/pulse.bmd',
      '    presentationClass: null',
      '    audioBus: null',
      '',
    ].join('\n')
    expectError(validateDeck(senseCard, 'deck.yaml').errors, { code: 'sense-target', path: 'cards[0].group', line: 6 })
  })

  it('rejects invalid PART_ID_PATTERN and CHAPTER_ID_PATTERN', () => {
    const badBook = VALID_BOOK.replace('parts: ["01"]', 'parts: ["1"]')
    expectError(validateBookMeta(badBook, 'book.yaml').errors, { code: 'invalid-id', path: 'parts[0]', line: 9 })

    const badPart = VALID_PART.replace('id: "01"', 'id: "p1"').replace('chapters: [ch01, ch02]', 'chapters: [ch01, c2]')
    const partResult = validatePart(badPart, 'parts/p1/part.yaml')
    expectError(partResult.errors, { code: 'invalid-id', path: 'id', line: 1 })
    expectError(partResult.errors, { code: 'invalid-id', path: 'chapters[1]', line: 4 })
  })

  it('rejects invalid availableByPart limits and missing part references', () => {
    const negative = VALID_DECK.replace('"01": 2', '"01": -1')
    expectError(validateDeck(negative, 'deck.yaml').errors, { code: 'invalid-value', path: 'availableByPart.01', line: 3 })

    const nonMonotonic = VALID_DECK.replace('  "01": 2', '  "01": 4\n  "02": 2')
    expectError(validateDeck(nonMonotonic, 'deck.yaml').errors, { code: 'monotonic-limit', path: 'availableByPart.02', line: 4 })

    const root = makeTempBook({
      'book.yaml': VALID_BOOK.replace('parts: ["01"]', 'parts: ["01", "02"]'),
      'deck.yaml': VALID_DECK,
      'laws.yaml': VALID_LAWS,
    })
    try {
      const loaded = loadBook(root)
      expectError(loaded.errors, { code: 'missing-reference', path: 'availableByPart.02', line: 3 })
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('rejects empty or missing glossary forms and invalid stages[].from', () => {
    const emptyForms = VALID_GLOSSARY.replace(
      'forms:\n  nom: { word: хиус, gloss: морозный ветер }\n  gen: { word: хиуса, gloss: морозного ветра }',
      'forms: {}',
    )
    expectError(validateGlossaryEntry(emptyForms, 'glossary/hius.yaml').errors, {
      code: 'invalid-value',
      path: 'forms',
      line: 4,
    })

    const missingGloss = VALID_GLOSSARY.replace('gen: { word: хиуса, gloss: морозного ветра }', 'gen: { word: хиуса }')
    expectError(validateGlossaryEntry(missingGloss, 'glossary/hius.yaml').errors, {
      code: 'missing-field',
      path: 'forms.gen.gloss',
      line: 6,
    })

    const badStage = VALID_GLOSSARY.replace('from: ch04', 'from: chapter-4')
    expectError(validateGlossaryEntry(badStage, 'glossary/hius.yaml').errors, {
      code: 'invalid-id',
      path: 'stages[1].from',
      line: 9,
    })
  })

  it('rejects invalid edition and replaceInteractive values', () => {
    const badEdition = VALID_EDITION.replace('edition: print', 'edition: web').replace(
      'replaceInteractive: print',
      'replaceInteractive: skip',
    )
    const result = validateEdition(badEdition, 'editions/web.yaml')
    expectError(result.errors, { code: 'invalid-value', path: 'edition', line: 1 })
    expectError(result.errors, { code: 'invalid-value', path: 'replaceInteractive', line: 9 })
  })

  it('detects character id mismatch with filename in loadBook', () => {
    const root = makeTempBook({
      'book.yaml': VALID_BOOK,
      'characters/ipsum.yaml': VALID_CHARACTER,
    })
    try {
      const loaded = loadBook(root)
      expectError(loaded.errors, { code: 'id-mismatch', path: 'id', line: 1 })
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
