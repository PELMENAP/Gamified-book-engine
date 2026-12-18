import { LAW_UNSET, MAX_CARDS, SEASON_NAMES, SEASON_WINTER } from '@gbe/format'
import type { DeckSource, LawSource, ReaderSnapshot, ResolvedChapter } from '@gbe/format'

export interface SnapshotOptions {
  cards?: readonly string[]
  laws?: Readonly<Record<string, string>>
  decay?: number
  night?: boolean
  season?: string
  runN?: number
  locale?: string
  defaultLocale?: string
  decayLength?: number
  glossaryStage?: number
}

export interface SnapshotBuildResult {
  snapshot: ReaderSnapshot | null
  errors: string[]
}

const DEFAULT_DECAY_LENGTH = 64
const INT16_MAX = 32767

export function buildSnapshot(
  options: SnapshotOptions,
  deck: DeckSource,
  laws: readonly LawSource[],
): SnapshotBuildResult {
  const errors: string[] = []

  const cardIndex = new Map<string, number>()
  for (let i = 0; i < deck.cards.length; i++) {
    const card = deck.cards[i]
    if (card !== undefined) cardIndex.set(card.id, i)
  }

  let cardsMask = 0
  const seenCards = new Set<string>()
  for (const id of options.cards ?? []) {
    if (seenCards.has(id)) {
      errors.push(`duplicate card "${id}"`)
      continue
    }
    seenCards.add(id)
    const idx = cardIndex.get(id)
    if (idx === undefined) {
      errors.push(`unknown card "${id}"`)
      continue
    }
    if (idx >= MAX_CARDS) {
      errors.push(`card "${id}" index ${idx} exceeds MAX_CARDS (${MAX_CARDS})`)
      continue
    }
    cardsMask |= 1 << idx
  }

  const lawById = new Map<string, { index: number; values: readonly string[] }>()
  for (let i = 0; i < laws.length; i++) {
    const law = laws[i]
    if (law !== undefined) lawById.set(law.id, { index: i, values: law.values })
  }

  const lawValues = new Uint8Array(laws.length)
  lawValues.fill(LAW_UNSET)
  for (const [lawId, rawValue] of Object.entries(options.laws ?? {})) {
    const law = lawById.get(lawId)
    if (law === undefined) {
      errors.push(`unknown law "${lawId}"`)
      continue
    }
    const valueIdx = law.values.indexOf(rawValue)
    if (valueIdx < 0) {
      errors.push(`unknown value "${rawValue}" for law "${lawId}"`)
      continue
    }
    lawValues[law.index] = valueIdx + 1
  }

  const decay = options.decay ?? 0
  if (!Number.isInteger(decay) || decay < 0) {
    errors.push(`invalid decay stage "${String(options.decay)}": expected a non-negative integer`)
  }

  let season = SEASON_WINTER
  if (options.season !== undefined) {
    const idx = SEASON_NAMES.indexOf(options.season)
    if (idx < 0) errors.push(`unknown season "${options.season}"`)
    else season = idx
  }

  const runN = options.runN ?? 1
  if (!Number.isInteger(runN) || runN < 0 || runN > INT16_MAX) {
    errors.push(`invalid run number "${String(options.runN)}": expected an integer in 0..${INT16_MAX}`)
  }

  const glossaryStage = options.glossaryStage ?? 0
  if (!Number.isInteger(glossaryStage) || glossaryStage < 0) {
    errors.push(`invalid glossary stage "${String(options.glossaryStage)}": expected a non-negative integer`)
  }

  const locale = options.locale ?? options.defaultLocale ?? ''
  if (locale.length === 0) errors.push('locale cannot be empty')

  if (errors.length > 0) return { snapshot: null, errors }

  const decayLength = Math.max(options.decayLength ?? DEFAULT_DECAY_LENGTH, 1)
  const decayStages = new Uint8Array(decayLength)
  decayStages.fill(decay)

  return {
    snapshot: {
      cards: cardsMask,
      laws: lawValues,
      time: { night: options.night ?? false, season },
      runN,
      locale,
      decayStages,
      seen: new Set(),
      marked: new Set(),
      facts: new Map(),
      copied: new Set(),
      glossaryStage,
    },
    errors: [],
  }
}

export function renderChapterText(chapter: ResolvedChapter): string {
  if (chapter.blockCount === 0) return ''
  const parts: string[] = []
  for (let i = 0; i < chapter.blockCount; i++) {
    const block = chapter.blocks[i]
    if (block === undefined) continue
    let text = ''
    for (let j = 0; j < block.runCount; j++) {
      const run = chapter.runs[block.runStart + j]
      if (run !== undefined) text += run.text
    }
    parts.push(text)
  }
  return parts.length === 0 ? '' : `${parts.join('\n\n')}\n`
}
