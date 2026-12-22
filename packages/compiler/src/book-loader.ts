import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { BookMeta, CharacterSource, DeckSource, EditionSource, GlossaryEntry, PartSource } from '@gbe/format'
import type { YamlError } from './yaml-errors.ts'
import {
  validateBookMeta,
  validateCharacter,
  validateDeck,
  validateEdition,
  validateGlossaryEntry,
  validateLaws,
  validatePart,
  validateThemes,
} from './yaml-validate.ts'
import type { LawsFile, ThemesFile } from './yaml-validate.ts'

export interface LoadedBook {
  root: string
  book: BookMeta | null
  deck: DeckSource | null
  laws: LawsFile | null
  themes: ThemesFile | null
  characters: CharacterSource[]
  glossary: GlossaryEntry[]
  parts: PartSource[]
  editions: EditionSource[]
  errors: YamlError[]
}

function listYamlFiles(dir: string): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.yaml'))
    .map((entry) => entry.name)
    .sort()
}

function listSubdirs(dir: string): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
}

function compareErrors(a: YamlError, b: YamlError): number {
  if (a.file !== b.file) return a.file < b.file ? -1 : 1
  if (a.line !== b.line) return a.line - b.line
  if (a.col !== b.col) return a.col - b.col
  if (a.path !== b.path) return a.path < b.path ? -1 : 1
  return 0
}

export function loadBook(rootDir: string, sharedDir = rootDir): LoadedBook {
  const errors: YamlError[] = []
  let book: BookMeta | null = null
  let deck: DeckSource | null = null
  let laws: LawsFile | null = null
  let themes: ThemesFile | null = null
  const characters: CharacterSource[] = []
  const glossary: GlossaryEntry[] = []
  const parts: PartSource[] = []
  const editions: EditionSource[] = []

  const bookPath = join(rootDir, 'book.yaml')
  if (existsSync(bookPath)) {
    const result = validateBookMeta(readFileSync(bookPath, 'utf8'), 'book.yaml')
    book = result.value
    errors.push(...result.errors)
  } else {
    errors.push({ code: 'missing-field', file: 'book.yaml', line: 1, col: 1, path: '', message: 'missing book.yaml' })
  }

  const localeOptions = book === null ? {} : { locales: book.locales }

  const deckPath = join(sharedDir, 'deck.yaml')
  if (existsSync(deckPath)) {
    const deckOptions = book === null ? {} : { locales: book.locales, parts: book.parts }
    const result = validateDeck(readFileSync(deckPath, 'utf8'), 'deck.yaml', deckOptions)
    deck = result.value
    errors.push(...result.errors)
  }

  const lawsPath = join(sharedDir, 'laws.yaml')
  if (existsSync(lawsPath)) {
    const result = validateLaws(readFileSync(lawsPath, 'utf8'), 'laws.yaml', localeOptions)
    laws = result.value
    errors.push(...result.errors)
  }

  const themesPath = join(rootDir, 'themes.yaml')
  if (existsSync(themesPath)) {
    const result = validateThemes(readFileSync(themesPath, 'utf8'), 'themes.yaml', localeOptions)
    themes = result.value
    errors.push(...result.errors)
  }

  const charactersDir = join(rootDir, 'characters')
  const seenCharIds = new Set<string>()
  for (const name of listYamlFiles(charactersDir)) {
    const rel = `characters/${name}`
    const expectedId = basename(name, '.yaml')
    const result = validateCharacter(readFileSync(join(charactersDir, name), 'utf8'), rel, {
      ...localeOptions,
      expectedId,
    })
    errors.push(...result.errors)
    if (result.value !== null) {
      if (seenCharIds.has(result.value.id)) {
        errors.push({
          code: 'duplicate-id',
          file: rel,
          line: 1,
          col: 1,
          path: 'id',
          message: `duplicate character id "${result.value.id}"`,
        })
      } else {
        seenCharIds.add(result.value.id)
        characters.push(result.value)
      }
    }
  }

  const glossaryDir = join(rootDir, 'glossary')
  for (const name of listYamlFiles(glossaryDir)) {
    const rel = `glossary/${name}`
    const result = validateGlossaryEntry(readFileSync(join(glossaryDir, name), 'utf8'), rel)
    errors.push(...result.errors)
    if (result.value !== null) glossary.push(result.value)
  }

  const partsDir = join(rootDir, 'parts')
  const seenPartIds = new Set<string>()
  for (const dirName of listSubdirs(partsDir)) {
    const partPath = join(partsDir, dirName, 'part.yaml')
    if (!existsSync(partPath)) continue
    const rel = `parts/${dirName}/part.yaml`
    const result = validatePart(readFileSync(partPath, 'utf8'), rel, localeOptions)
    errors.push(...result.errors)
    if (result.value !== null) {
      if (result.value.id !== dirName) {
        errors.push({
          code: 'id-mismatch',
          file: rel,
          line: 1,
          col: 1,
          path: 'id',
          message: `part id "${result.value.id}" does not match directory "${dirName}"`,
        })
      }
      if (seenPartIds.has(result.value.id)) {
        errors.push({
          code: 'duplicate-id',
          file: rel,
          line: 1,
          col: 1,
          path: 'id',
          message: `duplicate part id "${result.value.id}"`,
        })
      } else {
        seenPartIds.add(result.value.id)
        parts.push(result.value)
      }
    }
  }

  const editionsDir = join(rootDir, 'editions')
  for (const name of listYamlFiles(editionsDir)) {
    const rel = `editions/${name}`
    const result = validateEdition(readFileSync(join(editionsDir, name), 'utf8'), rel)
    errors.push(...result.errors)
    if (result.value !== null) editions.push(result.value)
  }

  errors.sort(compareErrors)
  return { root: rootDir, book, deck, laws, themes, characters, glossary, parts, editions, errors }
}
