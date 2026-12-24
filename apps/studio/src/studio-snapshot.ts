import {
  LAW_UNSET,
  MAX_CARDS,
  SEASON_AUTUMN,
  SEASON_SPRING,
  SEASON_SUMMER,
  SEASON_WINTER,
} from '@gbe/format'
import type { ReaderSnapshot } from '@gbe/format'
import type { StudioClientPayload } from './studio-decoder.ts'
import type { localSnapshot } from './studio-predicates.tsx'

export const SEASONS: readonly { value: number; label: string }[] = [
  { value: SEASON_WINTER, label: 'Зима' },
  { value: SEASON_SPRING, label: 'Весна' },
  { value: SEASON_SUMMER, label: 'Лето' },
  { value: SEASON_AUTUMN, label: 'Осень' },
]

export function maxBlockCount(payload: StudioClientPayload): number {
  if (payload.chapter === null) return 0
  let max = payload.chapter.blocks.length - 1
  for (const mod of payload.chapter.mods) {
    for (const block of mod.blocks ?? []) {
      if (block.index > max) max = block.index
    }
  }
  return max + 1
}

export function buildStudioSnapshot(
  payload: StudioClientPayload,
  selectedCards: readonly string[],
  lawValues: Readonly<Record<string, number>>,
  decayStage: number,
  night: boolean,
  season: number,
  runN: number,
  glossaryStage: number,
  locale: string,
  local: ReturnType<typeof localSnapshot>,
): ReaderSnapshot {
  let cardsMask = 0
  const selectedSet = new Set(selectedCards)
  for (let i = 0; i < payload.deck.cards.length && i < MAX_CARDS; i++) {
    const card = payload.deck.cards[i]
    if (card !== undefined && selectedSet.has(card.id)) {
      cardsMask |= 1 << i
    }
  }
  const laws = new Uint8Array(payload.laws.length)
  for (let i = 0; i < payload.laws.length; i++) {
    const law = payload.laws[i]
    if (law === undefined) continue
    laws[i] = lawValues[law.id] ?? LAW_UNSET
  }
  const decayStages = new Uint8Array(Math.max(1, maxBlockCount(payload)))
  decayStages.fill(decayStage)
  return {
    cards: cardsMask,
    laws,
    time: { night, season },
    runN,
    locale,
    ...local,
    decayStages,
    glossaryStage,
  }
}
