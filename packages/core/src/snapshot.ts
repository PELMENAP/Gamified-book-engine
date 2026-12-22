import { LAW_UNSET, LOG_FLAG_COPY, LOG_FLAG_HIGHLIGHT, LOG_FLAG_SEEN, MAX_CARDS } from '@gbe/format'
import type {
  BlockId,
  CardId,
  ChapterId,
  DeckSource,
  LawSource,
  Locale,
  PartId,
  ReaderSnapshot,
  ReadingPosition,
  ResolvedChapter,
  SaveFile,
  TimeState,
} from '@gbe/format'
import { decodeChapterLog } from './save-log.ts'

export interface BuildReaderSnapshotInput {
  save: SaveFile
  partId: PartId
  chapterId: ChapterId
  deck: DeckSource
  laws: readonly LawSource[]
  blockIds: readonly BlockId[]
  time: TimeState
  glossaryStage: number
  defaultLocale?: Locale
  activeCards?: readonly CardId[]
}

export function buildReaderSnapshot(input: BuildReaderSnapshotInput): ReaderSnapshot {
  const { save, deck, laws, blockIds } = input

  const cardIndex = new Map<string, number>()
  for (let i = 0; i < deck.cards.length && i < MAX_CARDS; i++) {
    const card = deck.cards[i]
    if (card !== undefined) cardIndex.set(card.id, i)
  }

  let cardsMask = 0
  const selectedCards = input.activeCards ?? save.cardsByPart[input.partId] ?? []
  for (const cardId of selectedCards) {
    const idx = cardIndex.get(cardId)
    if (idx !== undefined && idx >= 0 && idx < MAX_CARDS) {
      cardsMask |= 1 << idx
    }
  }

  const lawValues = new Uint8Array(laws.length)
  lawValues.fill(LAW_UNSET)
  for (let i = 0; i < laws.length; i++) {
    const law = laws[i]
    if (law === undefined) continue
    const selected = save.laws[law.id]
    if (selected === undefined) continue
    const valueIdx = law.values.indexOf(selected)
    if (valueIdx >= 0) lawValues[i] = valueIdx + 1
  }

  const seen = new Set<BlockId>()
  const marked = new Set<BlockId>()
  const copied = new Set<ChapterId>()
  const decayStages = new Uint8Array(blockIds.length)

  const blockIndex = new Map<string, number>()
  for (let i = 0; i < blockIds.length; i++) {
    const id = blockIds[i]
    if (id !== undefined) blockIndex.set(id, i)
  }

  for (const highlight of save.highlights) {
    marked.add(highlight.block)
  }

  for (const record of save.settings.log ? save.chapters : []) {
    const decoded = decodeChapterLog(record)
    if (decoded.log === null) continue
    let chapterCopied = false
    for (let i = 0; i < record.blocks.length; i++) {
      const id = record.blocks[i]
      if (id === undefined) continue
      const flags = decoded.log.flags[i] ?? 0
      if ((flags & LOG_FLAG_SEEN) !== 0) seen.add(id)
      if ((flags & LOG_FLAG_HIGHLIGHT) !== 0) marked.add(id)
      if ((flags & LOG_FLAG_COPY) !== 0) chapterCopied = true
      if (record.chapter === input.chapterId) {
        const targetIdx = blockIndex.get(id)
        if (targetIdx !== undefined) {
          const stage = decoded.log.decayStage[i] ?? 0
          if (stage > (decayStages[targetIdx] ?? 0)) decayStages[targetIdx] = stage
        }
      }
    }
    if (chapterCopied) copied.add(record.chapter)
  }

  const facts = new Map<string, string>()
  for (const [key, value] of Object.entries(save.facts)) {
    facts.set(key, value)
  }

  const locale = save.settings.locale.length > 0 ? save.settings.locale : (input.defaultLocale ?? '')

  return {
    cards: cardsMask,
    laws: lawValues,
    time: { night: input.time.night, season: input.time.season },
    runN: save.runN,
    locale,
    decayStages,
    seen,
    marked,
    facts,
    copied,
    glossaryStage: input.glossaryStage,
  }
}

export function resolveReadingPosition(
  position: ReadingPosition | null,
  chapterBlockOrder: readonly BlockId[],
  resolved: ResolvedChapter,
): ReadingPosition | null {
  if (position === null || resolved.blockCount === 0) return null

  const visible = new Set<BlockId>()
  for (let i = 0; i < resolved.blockCount; i++) {
    const block = resolved.blocks[i]
    if (block !== undefined) visible.add(block.id)
  }

  if (visible.has(position.block)) {
    return { block: position.block, offset: Math.max(0, position.offset) }
  }

  const startIdx = chapterBlockOrder.indexOf(position.block)
  if (startIdx >= 0) {
    for (let i = startIdx + 1; i < chapterBlockOrder.length; i++) {
      const candidate = chapterBlockOrder[i]
      if (candidate !== undefined && visible.has(candidate)) {
        return { block: candidate, offset: 0 }
      }
    }
  }

  const last = resolved.blocks[resolved.blockCount - 1]
  return last === undefined ? null : { block: last.id, offset: 0 }
}
