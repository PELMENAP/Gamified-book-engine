import { CHAPTER_ID_PATTERN, PART_ID_PATTERN } from '@gbe/format'
import type {
  BookMeta,
  CardGroup,
  CardSource,
  CharacterSource,
  DeckSource,
  EditionSource,
  GlossaryEntry,
  GlossaryForm,
  GlossaryStage,
  LawSource,
  PartSource,
  ThemeSource,
} from '@gbe/format'
import { isScalar } from 'yaml'
import type { YamlValidationResult } from './yaml-errors.ts'
import { failValidation, finishValidation, parseYaml, pathIndex, pathProp } from './yaml-reader.ts'

export interface LawsFile {
  format: number
  laws: LawSource[]
}

export interface ThemesFile {
  format: number
  themes: ThemeSource[]
}

export interface LocaleValidationOptions {
  locales?: readonly string[]
}

export interface DeckValidationOptions extends LocaleValidationOptions {
  parts?: readonly string[]
}

export interface CharacterValidationOptions extends LocaleValidationOptions {
  expectedId?: string
}

const BOOK_KEYS = new Set(['format', 'id', 'title', 'author', 'defaultLocale', 'locales', 'contentVersion', 'parts'])
const DECK_KEYS = new Set(['format', 'availableByPart', 'cards'])
const CARD_KEYS = new Set([
  'id',
  'group',
  'affectsText',
  'unlockPart',
  'excludes',
  'title',
  'blurb',
  'preview',
  'presentationClass',
  'audioBus',
])
const CARD_GROUPS = new Set<string>(['text', 'view', 'sense', 'rule'])
const LAWS_FILE_KEYS = new Set(['format', 'laws'])
const LAW_KEYS = new Set(['id', 'values', 'title'])
const THEMES_FILE_KEYS = new Set(['format', 'themes'])
const THEME_KEYS = new Set(['id', 'title', 'sensitive'])
const CHARACTER_KEYS = new Set(['id', 'name', 'font', 'color', 'lineRhythm', 'avatar', 'avatarByMood'])
const GLOSSARY_KEYS = new Set(['word', 'meaning', 'origin', 'forms', 'stages'])
const GLOSSARY_FORM_KEYS = new Set(['word', 'gloss'])
const GLOSSARY_STAGE_KEYS = new Set(['from', 'show'])
const PART_KEYS = new Set(['id', 'title', 'chapters'])
const EDITION_KEYS = new Set(['edition', 'cards', 'laws', 'decay', 'time', 'glossaryStage', 'replaceInteractive'])
const EDITION_TIME_KEYS = new Set(['night'])
const EDITION_KINDS = new Set<string>(['print', 'epub'])

export function validateBookMeta(source: string, file = 'book.yaml'): YamlValidationResult<BookMeta> {
  const { validator, root } = parseYaml(source, file)
  if (root === null) return failValidation(validator)
  const map = validator.readMap(root, '', BOOK_KEYS)
  if (map === null) return failValidation(validator)

  const format = validator.readFormat(map, root)
  const idEntry = validator.getRequired(map, 'id', '', root)
  const id = idEntry === null ? null : validator.readString(idEntry, 'id', true)
  const authorEntry = validator.getRequired(map, 'author', '', root)
  const author = authorEntry === null ? null : validator.readString(authorEntry, 'author', false)
  const localesEntry = validator.getRequired(map, 'locales', '', root)
  const locales =
    localesEntry === null
      ? null
      : validator.readStringArray(localesEntry, 'locales', { nonEmpty: true, unique: true, minLength: 1 })
  const defaultLocaleEntry = validator.getRequired(map, 'defaultLocale', '', root)
  const defaultLocale = defaultLocaleEntry === null ? null : validator.readString(defaultLocaleEntry, 'defaultLocale', true)
  if (defaultLocale !== null && locales !== null && !locales.includes(defaultLocale)) {
    validator.add(
      'missing-reference',
      'defaultLocale',
      `defaultLocale "${defaultLocale}" is not listed in locales`,
      defaultLocaleEntry?.valueNode,
      defaultLocaleEntry?.keyNode,
    )
  }
  const titleEntry = validator.getRequired(map, 'title', '', root)
  const title = titleEntry === null ? null : validator.readLocalizedText(titleEntry, 'title', locales ?? undefined)
  const contentVersionEntry = validator.getRequired(map, 'contentVersion', '', root)
  const contentVersion = contentVersionEntry === null ? null : validator.readInt(contentVersionEntry, 'contentVersion', 1)
  const partsEntry = validator.getRequired(map, 'parts', '', root)
  const parts =
    partsEntry === null
      ? null
      : validator.readStringArray(partsEntry, 'parts', {
          nonEmpty: true,
          unique: true,
          pattern: PART_ID_PATTERN,
          patternLabel: 'part id',
        })

  if (
    format === null ||
    id === null ||
    title === null ||
    author === null ||
    defaultLocale === null ||
    locales === null ||
    contentVersion === null ||
    parts === null
  ) {
    return failValidation(validator)
  }
  return finishValidation(validator, { format, id, title, author, defaultLocale, locales, contentVersion, parts })
}

export function validateDeck(
  source: string,
  file = 'deck.yaml',
  options: DeckValidationOptions = {},
): YamlValidationResult<DeckSource> {
  const { validator, root } = parseYaml(source, file)
  if (root === null) return failValidation(validator)
  const map = validator.readMap(root, '', DECK_KEYS)
  if (map === null) return failValidation(validator)

  const format = validator.readFormat(map, root)
  const availableByPart: Record<string, number> = {}
  const availEntry = validator.getRequired(map, 'availableByPart', '', root)
  if (availEntry !== null) {
    const availMap = validator.readMap(availEntry.valueNode, 'availableByPart', null, availEntry.keyNode)
    if (availMap !== null) {
      const ordered: { partId: string; count: number; valueNode: unknown; keyNode: unknown }[] = []
      for (const [partId, partEntry] of availMap) {
        const partPath = pathProp('availableByPart', partId)
        if (!PART_ID_PATTERN.test(partId)) {
          validator.add('invalid-id', partPath, `invalid part id "${partId}"`, partEntry.keyNode, availEntry.valueNode)
          continue
        }
        const count = validator.readInt(partEntry, partPath, 0)
        if (count !== null) {
          availableByPart[partId] = count
          ordered.push({ partId, count, valueNode: partEntry.valueNode, keyNode: partEntry.keyNode })
        }
      }
      ordered.sort((a, b) => (a.partId < b.partId ? -1 : a.partId > b.partId ? 1 : 0))
      for (let i = 1; i < ordered.length; i++) {
        const prev = ordered[i - 1]
        const curr = ordered[i]
        if (prev !== undefined && curr !== undefined && curr.count < prev.count) {
          validator.add(
            'monotonic-limit',
            pathProp('availableByPart', curr.partId),
            `part "${curr.partId}" limit (${curr.count}) is less than part "${prev.partId}" limit (${prev.count})`,
            curr.valueNode,
            curr.keyNode,
          )
        }
      }
      if (options.parts !== undefined) {
        for (const declaredPart of options.parts) {
          if (!availMap.has(declaredPart)) {
            validator.add(
              'missing-reference',
              pathProp('availableByPart', declaredPart),
              `missing availableByPart limit for part "${declaredPart}"`,
              availEntry.valueNode,
              availEntry.keyNode,
            )
          }
        }
      }
    }
  }

  const cardsEntry = validator.getRequired(map, 'cards', '', root)
  const cardItems = cardsEntry === null ? null : validator.readSeq(cardsEntry, 'cards')
  const cards: CardSource[] = []
  const cardById = new Map<string, CardSource>()
  const excludeRefs: { cardIndex: number; cardId: string; refs: { target: string; index: number; node: unknown }[] }[] = []

  if (cardItems !== null) {
    for (let i = 0; i < cardItems.length; i++) {
      const item = cardItems[i]
      const cardPath = pathIndex('cards', i)
      const cardMap = validator.readMap(item, cardPath, CARD_KEYS, cardsEntry?.valueNode)
      if (cardMap === null) continue

      const idEntry = validator.getRequired(cardMap, 'id', cardPath, item)
      const id = idEntry === null ? null : validator.readString(idEntry, pathProp(cardPath, 'id'), true)
      if (id !== null && cardById.has(id)) {
        validator.add('duplicate-id', pathProp(cardPath, 'id'), `duplicate card id "${id}"`, idEntry?.valueNode, idEntry?.keyNode)
      }

      const groupEntry = validator.getRequired(cardMap, 'group', cardPath, item)
      const rawGroup = groupEntry === null ? null : validator.readString(groupEntry, pathProp(cardPath, 'group'), true)
      let group: CardGroup | null = null
      if (rawGroup !== null) {
        if (CARD_GROUPS.has(rawGroup)) {
          group = rawGroup as CardGroup
        } else {
          validator.add(
            'invalid-value',
            pathProp(cardPath, 'group'),
            `invalid card group "${rawGroup}"`,
            groupEntry?.valueNode,
            groupEntry?.keyNode,
          )
        }
      }

      const affectsEntry = validator.getRequired(cardMap, 'affectsText', cardPath, item)
      const affectsText = affectsEntry === null ? null : validator.readBoolean(affectsEntry, pathProp(cardPath, 'affectsText'))
      const unlockEntry = validator.getRequired(cardMap, 'unlockPart', cardPath, item)
      const unlockPart = unlockEntry === null ? null : validator.readInt(unlockEntry, pathProp(cardPath, 'unlockPart'), 1)

      const excludes: string[] = []
      const refs: { target: string; index: number; node: unknown }[] = []
      const excludesEntry = validator.getRequired(cardMap, 'excludes', cardPath, item)
      if (excludesEntry !== null) {
        const exItems = validator.readSeq(excludesEntry, pathProp(cardPath, 'excludes'))
        if (exItems !== null) {
          const seenEx = new Set<string>()
          for (let j = 0; j < exItems.length; j++) {
            const exItem = exItems[j]
            const exPath = pathIndex(pathProp(cardPath, 'excludes'), j)
            if (!isScalar(exItem) || typeof exItem.value !== 'string' || exItem.value.length === 0) {
              validator.add('invalid-type', exPath, 'expected a non-empty card id string', exItem, excludesEntry.valueNode)
              continue
            }
            const target = exItem.value
            if (seenEx.has(target)) {
              validator.add('duplicate-id', exPath, `duplicate exclude "${target}"`, exItem, excludesEntry.valueNode)
              continue
            }
            seenEx.add(target)
            excludes.push(target)
            refs.push({ target, index: j, node: exItem })
          }
        }
      }

      const titleEntry = validator.getRequired(cardMap, 'title', cardPath, item)
      const title =
        titleEntry === null ? null : validator.readLocalizedText(titleEntry, pathProp(cardPath, 'title'), options.locales)
      const blurbEntry = validator.getRequired(cardMap, 'blurb', cardPath, item)
      const blurb =
        blurbEntry === null ? null : validator.readLocalizedText(blurbEntry, pathProp(cardPath, 'blurb'), options.locales)
      const previewEntry = validator.getRequired(cardMap, 'preview', cardPath, item)
      const preview = previewEntry === null ? null : validator.readString(previewEntry, pathProp(cardPath, 'preview'), true)
      const presEntry = validator.getRequired(cardMap, 'presentationClass', cardPath, item)
      const presentationClass =
        presEntry === null ? { ok: false as const } : validator.readNullableString(presEntry, pathProp(cardPath, 'presentationClass'))
      const audioEntry = validator.getRequired(cardMap, 'audioBus', cardPath, item)
      const audioBus =
        audioEntry === null ? { ok: false as const } : validator.readNullableString(audioEntry, pathProp(cardPath, 'audioBus'))

      if (group === 'sense' && presentationClass.ok && audioBus.ok && presentationClass.value === null && audioBus.value === null) {
        validator.add(
          'sense-target',
          pathProp(cardPath, 'group'),
          'sense card must specify non-null audioBus or presentationClass',
          groupEntry?.valueNode,
          item,
        )
      }

      if (
        id !== null &&
        group !== null &&
        affectsText !== null &&
        unlockPart !== null &&
        title !== null &&
        blurb !== null &&
        preview !== null &&
        presentationClass.ok &&
        audioBus.ok
      ) {
        const card: CardSource = {
          id,
          group,
          affectsText,
          unlockPart,
          excludes,
          title,
          blurb,
          preview,
          presentationClass: presentationClass.value,
          audioBus: audioBus.value,
        }
        cards.push(card)
        if (!cardById.has(id)) {
          cardById.set(id, card)
          excludeRefs.push({ cardIndex: i, cardId: id, refs })
        }
      }
    }
  }

  for (const entry of excludeRefs) {
    for (const ref of entry.refs) {
      const refPath = pathIndex(pathProp(pathIndex('cards', entry.cardIndex), 'excludes'), ref.index)
      if (ref.target === entry.cardId) {
        validator.add('self-exclude', refPath, `card "${entry.cardId}" cannot exclude itself`, ref.node)
        continue
      }
      const other = cardById.get(ref.target)
      if (other === undefined) {
        validator.add('missing-reference', refPath, `unknown card id "${ref.target}" in excludes`, ref.node)
        continue
      }
      if (!other.excludes.includes(entry.cardId)) {
        validator.add(
          'asymmetric-exclude',
          refPath,
          `card "${entry.cardId}" excludes "${ref.target}", but "${ref.target}" does not exclude "${entry.cardId}"`,
          ref.node,
        )
      }
    }
  }

  if (format === null || availEntry === null || cardItems === null) return failValidation(validator)
  return finishValidation(validator, { format, availableByPart, cards })
}

export function validateLaws(
  source: string,
  file = 'laws.yaml',
  options: LocaleValidationOptions = {},
): YamlValidationResult<LawsFile> {
  const { validator, root } = parseYaml(source, file)
  if (root === null) return failValidation(validator)
  const map = validator.readMap(root, '', LAWS_FILE_KEYS)
  if (map === null) return failValidation(validator)

  const format = validator.readFormat(map, root)
  const lawsEntry = validator.getRequired(map, 'laws', '', root)
  const lawItems = lawsEntry === null ? null : validator.readSeq(lawsEntry, 'laws')
  const laws: LawSource[] = []
  const seenIds = new Set<string>()

  if (lawItems !== null) {
    for (let i = 0; i < lawItems.length; i++) {
      const item = lawItems[i]
      const lawPath = pathIndex('laws', i)
      const lawMap = validator.readMap(item, lawPath, LAW_KEYS, lawsEntry?.valueNode)
      if (lawMap === null) continue

      const idEntry = validator.getRequired(lawMap, 'id', lawPath, item)
      const id = idEntry === null ? null : validator.readString(idEntry, pathProp(lawPath, 'id'), true)
      if (id !== null) {
        if (seenIds.has(id)) {
          validator.add('duplicate-id', pathProp(lawPath, 'id'), `duplicate law id "${id}"`, idEntry?.valueNode, idEntry?.keyNode)
        }
        seenIds.add(id)
      }

      const valuesEntry = validator.getRequired(lawMap, 'values', lawPath, item)
      const values =
        valuesEntry === null
          ? null
          : validator.readStringArray(valuesEntry, pathProp(lawPath, 'values'), { nonEmpty: true, unique: true, minLength: 2 })
      if (values !== null && values.length < 2) {
        validator.add(
          'invalid-value',
          pathProp(lawPath, 'values'),
          'law must define at least 2 unique values',
          valuesEntry?.valueNode,
          valuesEntry?.keyNode,
        )
      }

      const titleEntry = validator.getRequired(lawMap, 'title', lawPath, item)
      const title =
        titleEntry === null ? null : validator.readLocalizedText(titleEntry, pathProp(lawPath, 'title'), options.locales)

      if (id !== null && values !== null && title !== null) laws.push({ id, values, title })
    }
  }

  if (format === null || lawItems === null) return failValidation(validator)
  return finishValidation(validator, { format, laws })
}

export function validateThemes(
  source: string,
  file = 'themes.yaml',
  options: LocaleValidationOptions = {},
): YamlValidationResult<ThemesFile> {
  const { validator, root } = parseYaml(source, file)
  if (root === null) return failValidation(validator)
  const map = validator.readMap(root, '', THEMES_FILE_KEYS)
  if (map === null) return failValidation(validator)

  const format = validator.readFormat(map, root)
  const themesEntry = validator.getRequired(map, 'themes', '', root)
  const themeItems = themesEntry === null ? null : validator.readSeq(themesEntry, 'themes')
  const themes: ThemeSource[] = []
  const seenIds = new Set<string>()

  if (themeItems !== null) {
    for (let i = 0; i < themeItems.length; i++) {
      const item = themeItems[i]
      const themePath = pathIndex('themes', i)
      const themeMap = validator.readMap(item, themePath, THEME_KEYS, themesEntry?.valueNode)
      if (themeMap === null) continue

      const idEntry = validator.getRequired(themeMap, 'id', themePath, item)
      const id = idEntry === null ? null : validator.readString(idEntry, pathProp(themePath, 'id'), true)
      if (id !== null) {
        if (seenIds.has(id)) {
          validator.add('duplicate-id', pathProp(themePath, 'id'), `duplicate theme id "${id}"`, idEntry?.valueNode, idEntry?.keyNode)
        }
        seenIds.add(id)
      }

      const titleEntry = validator.getRequired(themeMap, 'title', themePath, item)
      const title =
        titleEntry === null ? null : validator.readLocalizedText(titleEntry, pathProp(themePath, 'title'), options.locales)
      const sensitiveEntry = validator.getRequired(themeMap, 'sensitive', themePath, item)
      const sensitive =
        sensitiveEntry === null ? null : validator.readBoolean(sensitiveEntry, pathProp(themePath, 'sensitive'))

      if (id !== null && title !== null && sensitive !== null) themes.push({ id, title, sensitive })
    }
  }

  if (format === null || themeItems === null) return failValidation(validator)
  return finishValidation(validator, { format, themes })
}

export function validateCharacter(
  source: string,
  file = 'character.yaml',
  options: CharacterValidationOptions = {},
): YamlValidationResult<CharacterSource> {
  const { validator, root } = parseYaml(source, file)
  if (root === null) return failValidation(validator)
  const map = validator.readMap(root, '', CHARACTER_KEYS)
  if (map === null) return failValidation(validator)

  const idEntry = validator.getRequired(map, 'id', '', root)
  const id = idEntry === null ? null : validator.readString(idEntry, 'id', true)
  if (id !== null && options.expectedId !== undefined && id !== options.expectedId) {
    validator.add(
      'id-mismatch',
      'id',
      `character id "${id}" does not match filename "${options.expectedId}"`,
      idEntry?.valueNode,
      idEntry?.keyNode,
    )
  }

  const nameEntry = validator.getRequired(map, 'name', '', root)
  const name = nameEntry === null ? null : validator.readLocalizedText(nameEntry, 'name', options.locales)
  const fontEntry = validator.getRequired(map, 'font', '', root)
  const font = fontEntry === null ? { ok: false as const } : validator.readNullableString(fontEntry, 'font')
  const colorEntry = validator.getRequired(map, 'color', '', root)
  const color = colorEntry === null ? { ok: false as const } : validator.readNullableString(colorEntry, 'color')
  const rhythmEntry = validator.getRequired(map, 'lineRhythm', '', root)
  const lineRhythm = rhythmEntry === null ? { ok: false as const } : validator.readNullableNumber(rhythmEntry, 'lineRhythm')
  const avatarEntry = validator.getRequired(map, 'avatar', '', root)
  const avatar = avatarEntry === null ? { ok: false as const } : validator.readNullableString(avatarEntry, 'avatar')
  const moodEntry = validator.getRequired(map, 'avatarByMood', '', root)
  const avatarByMood = moodEntry === null ? null : validator.readStringMap(moodEntry, 'avatarByMood')

  if (id === null || name === null || !font.ok || !color.ok || !lineRhythm.ok || !avatar.ok || avatarByMood === null) {
    return failValidation(validator)
  }
  return finishValidation(validator, {
    id,
    name,
    font: font.value,
    color: color.value,
    lineRhythm: lineRhythm.value,
    avatar: avatar.value,
    avatarByMood,
  })
}

export function validateGlossaryEntry(source: string, file = 'glossary.yaml'): YamlValidationResult<GlossaryEntry> {
  const { validator, root } = parseYaml(source, file)
  if (root === null) return failValidation(validator)
  const map = validator.readMap(root, '', GLOSSARY_KEYS)
  if (map === null) return failValidation(validator)

  const wordEntry = validator.getRequired(map, 'word', '', root)
  const word = wordEntry === null ? null : validator.readString(wordEntry, 'word', true)
  const meaningEntry = validator.getRequired(map, 'meaning', '', root)
  const meaning = meaningEntry === null ? null : validator.readString(meaningEntry, 'meaning', true)
  const originEntry = validator.getRequired(map, 'origin', '', root)
  const origin = originEntry === null ? { ok: false as const } : validator.readNullableString(originEntry, 'origin')

  const forms: Record<string, GlossaryForm> = {}
  const formsEntry = validator.getRequired(map, 'forms', '', root)
  if (formsEntry !== null) {
    const formsMap = validator.readMap(formsEntry.valueNode, 'forms', null, formsEntry.keyNode)
    if (formsMap !== null) {
      if (formsMap.size === 0) {
        validator.add('invalid-value', 'forms', 'glossary entry must define at least one form', formsEntry.valueNode, formsEntry.keyNode)
      }
      for (const [formKey, formEntry] of formsMap) {
        const formPath = pathProp('forms', formKey)
        if (formKey.length === 0) {
          validator.add('invalid-value', formPath, 'form key must be non-empty', formEntry.keyNode, formsEntry.valueNode)
          continue
        }
        const formObj = validator.readMap(formEntry.valueNode, formPath, GLOSSARY_FORM_KEYS, formEntry.keyNode)
        if (formObj === null) continue
        const fwEntry = validator.getRequired(formObj, 'word', formPath, formEntry.valueNode)
        const fw = fwEntry === null ? null : validator.readString(fwEntry, pathProp(formPath, 'word'), true)
        const fgEntry = validator.getRequired(formObj, 'gloss', formPath, formEntry.valueNode)
        const fg = fgEntry === null ? null : validator.readString(fgEntry, pathProp(formPath, 'gloss'), true)
        if (fw !== null && fg !== null) forms[formKey] = { word: fw, gloss: fg }
      }
    }
  }

  const stages: GlossaryStage[] = []
  const stagesEntry = validator.getRequired(map, 'stages', '', root)
  if (stagesEntry !== null) {
    const stageItems = validator.readSeq(stagesEntry, 'stages')
    if (stageItems !== null) {
      for (let i = 0; i < stageItems.length; i++) {
        const item = stageItems[i]
        const stagePath = pathIndex('stages', i)
        const stageMap = validator.readMap(item, stagePath, GLOSSARY_STAGE_KEYS, stagesEntry.valueNode)
        if (stageMap === null) continue
        const fromEntry = validator.getRequired(stageMap, 'from', stagePath, item)
        const from = fromEntry === null ? null : validator.readString(fromEntry, pathProp(stagePath, 'from'), true)
        if (from !== null && !CHAPTER_ID_PATTERN.test(from)) {
          validator.add('invalid-id', pathProp(stagePath, 'from'), `invalid chapter id "${from}"`, fromEntry?.valueNode, fromEntry?.keyNode)
        }
        const showEntry = validator.getRequired(stageMap, 'show', stagePath, item)
        const show = showEntry === null ? null : validator.readString(showEntry, pathProp(stagePath, 'show'), true)
        if (from !== null && show !== null) stages.push({ from, show })
      }
    }
  }

  if (word === null || meaning === null || !origin.ok || formsEntry === null || stagesEntry === null) {
    return failValidation(validator)
  }
  return finishValidation(validator, { word, meaning, origin: origin.value, forms, stages })
}

export function validatePart(
  source: string,
  file = 'part.yaml',
  options: LocaleValidationOptions = {},
): YamlValidationResult<PartSource> {
  const { validator, root } = parseYaml(source, file)
  if (root === null) return failValidation(validator)
  const map = validator.readMap(root, '', PART_KEYS)
  if (map === null) return failValidation(validator)

  const idEntry = validator.getRequired(map, 'id', '', root)
  const id = idEntry === null ? null : validator.readString(idEntry, 'id', true)
  if (id !== null && !PART_ID_PATTERN.test(id)) {
    validator.add('invalid-id', 'id', `invalid part id "${id}"`, idEntry?.valueNode, idEntry?.keyNode)
  }
  const titleEntry = validator.getRequired(map, 'title', '', root)
  const title = titleEntry === null ? null : validator.readLocalizedText(titleEntry, 'title', options.locales)
  const chaptersEntry = validator.getRequired(map, 'chapters', '', root)
  const chapters =
    chaptersEntry === null
      ? null
      : validator.readStringArray(chaptersEntry, 'chapters', {
          nonEmpty: true,
          unique: true,
          pattern: CHAPTER_ID_PATTERN,
          patternLabel: 'chapter id',
        })

  if (id === null || title === null || chapters === null) return failValidation(validator)
  return finishValidation(validator, { id, title, chapters })
}

export function validateEdition(source: string, file = 'edition.yaml'): YamlValidationResult<EditionSource> {
  const { validator, root } = parseYaml(source, file)
  if (root === null) return failValidation(validator)
  const map = validator.readMap(root, '', EDITION_KEYS)
  if (map === null) return failValidation(validator)

  const editionEntry = validator.getRequired(map, 'edition', '', root)
  const rawEdition = editionEntry === null ? null : validator.readString(editionEntry, 'edition', true)
  let edition: 'print' | 'epub' | null = null
  if (rawEdition !== null) {
    if (EDITION_KINDS.has(rawEdition)) {
      edition = rawEdition as 'print' | 'epub'
    } else {
      validator.add(
        'invalid-value',
        'edition',
        `expected "print" or "epub", got "${rawEdition}"`,
        editionEntry?.valueNode,
        editionEntry?.keyNode,
      )
    }
  }

  const cardsEntry = validator.getRequired(map, 'cards', '', root)
  const cards = cardsEntry === null ? null : validator.readStringArray(cardsEntry, 'cards', { nonEmpty: true, unique: true })
  const lawsEntry = validator.getRequired(map, 'laws', '', root)
  const laws = lawsEntry === null ? null : validator.readStringMap(lawsEntry, 'laws')
  const decayEntry = validator.getRequired(map, 'decay', '', root)
  const decay = decayEntry === null ? null : validator.readInt(decayEntry, 'decay', 0)

  let night: boolean | null = null
  const timeEntry = validator.getRequired(map, 'time', '', root)
  if (timeEntry !== null) {
    const timeMap = validator.readMap(timeEntry.valueNode, 'time', EDITION_TIME_KEYS, timeEntry.keyNode)
    if (timeMap !== null) {
      const nightEntry = validator.getRequired(timeMap, 'night', 'time', timeEntry.valueNode)
      night = nightEntry === null ? null : validator.readBoolean(nightEntry, 'time.night')
    }
  }

  let glossaryStage: 'final' | number | null = null
  const stageEntry = validator.getRequired(map, 'glossaryStage', '', root)
  if (stageEntry !== null) {
    if (isScalar(stageEntry.valueNode) && stageEntry.valueNode.value === 'final') {
      glossaryStage = 'final'
    } else if (
      isScalar(stageEntry.valueNode) &&
      typeof stageEntry.valueNode.value === 'number' &&
      Number.isInteger(stageEntry.valueNode.value) &&
      stageEntry.valueNode.value >= 0
    ) {
      glossaryStage = stageEntry.valueNode.value
    } else {
      validator.add(
        'invalid-value',
        'glossaryStage',
        'expected "final" or a non-negative integer',
        stageEntry.valueNode,
        stageEntry.keyNode,
      )
    }
  }

  const replaceEntry = validator.getRequired(map, 'replaceInteractive', '', root)
  const rawReplace = replaceEntry === null ? null : validator.readString(replaceEntry, 'replaceInteractive', true)
  let replaceInteractive: 'print' | null = null
  if (rawReplace !== null) {
    if (rawReplace === 'print') {
      replaceInteractive = 'print'
    } else {
      validator.add(
        'invalid-value',
        'replaceInteractive',
        `expected "print", got "${rawReplace}"`,
        replaceEntry?.valueNode,
        replaceEntry?.keyNode,
      )
    }
  }

  if (
    edition === null ||
    cards === null ||
    laws === null ||
    decay === null ||
    night === null ||
    glossaryStage === null ||
    replaceInteractive === null
  ) {
    return failValidation(validator)
  }
  return finishValidation(validator, { edition, cards, laws, decay, time: { night }, glossaryStage, replaceInteractive })
}
