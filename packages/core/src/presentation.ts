import type { BlockId, CardId, CompiledChapter, DeckSource, Pace, ResolvedChapter, SceneId } from '@gbe/format'

export const SIMPLIFY_VOICES_CLASS = 'gbe-voices-simple'
export const MAX_THEME_BITS = 31

export interface CollectPresentationOptions {
  simplifyVoices?: boolean
}

export interface MotifOccurrence {
  blockIndex: number
  blockId: BlockId
}

export interface MotifIndex {
  byTheme: Map<number, MotifOccurrence[]>
}

export interface AtlasLabels {
  speakers?: readonly string[]
  moods?: readonly string[]
  themes?: readonly string[]
}

export interface AtlasEntry {
  sceneId: SceneId
  firstVisibleBlockId: BlockId
  firstVisibleBlockIndex: number
  pov: number | null
  povLabel: string | null
  mood: number
  moodLabel: string
  pace: Pace
  themes: number
  participantSpeakers: number[]
  participantLabels: string[]
}

export function collectPresentationClasses(
  deck: DeckSource,
  activeCards: readonly CardId[],
  options: CollectPresentationOptions = {},
): string[] {
  const activeSet = new Set<CardId>(activeCards)
  const found = new Set<string>()
  for (let i = 0; i < deck.cards.length; i++) {
    const card = deck.cards[i]
    if (card === undefined || !activeSet.has(card.id)) continue
    if (card.presentationClass !== null && card.presentationClass.length > 0) {
      found.add(card.presentationClass)
    }
  }
  if (options.simplifyVoices === true) {
    found.add(SIMPLIFY_VOICES_CLASS)
  }
  const result = Array.from(found)
  result.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  return result
}

export function buildMotifIndex(chapter: CompiledChapter, resolved: ResolvedChapter): MotifIndex {
  const byTheme = new Map<number, MotifOccurrence[]>()
  for (let i = 0; i < resolved.blockCount; i++) {
    const resolvedBlock = resolved.blocks[i]
    if (resolvedBlock === undefined) continue
    const sourceBlock = chapter.blocks[resolvedBlock.source]
    const themes = sourceBlock?.themes ?? 0
    if (themes === 0) continue
    for (let bit = 0; bit < MAX_THEME_BITS; bit++) {
      if (((themes >>> bit) & 1) === 0) continue
      let list = byTheme.get(bit)
      if (list === undefined) {
        list = []
        byTheme.set(bit, list)
      }
      list.push({ blockIndex: i, blockId: resolvedBlock.id })
    }
  }
  return { byTheme }
}

export function findPreviousMotifOccurrence(
  index: MotifIndex,
  themeBit: number,
  currentBlockIndex: number,
): MotifOccurrence | null {
  if (themeBit < 0 || themeBit >= MAX_THEME_BITS) return null
  const list = index.byTheme.get(themeBit)
  if (list === undefined || list.length === 0) return null
  let found: MotifOccurrence | null = null
  for (let i = 0; i < list.length; i++) {
    const entry = list[i]
    if (entry === undefined) continue
    if (entry.blockIndex < currentBlockIndex) {
      found = entry
    } else {
      break
    }
  }
  return found
}

export function buildAtlasEntries(
  chapter: CompiledChapter,
  resolved: ResolvedChapter,
  labels: AtlasLabels = {},
): AtlasEntry[] {
  const entries: AtlasEntry[] = []
  for (let s = 0; s < chapter.scenes.length; s++) {
    const scene = chapter.scenes[s]
    if (scene === undefined) continue
    const sceneStart = scene.firstBlock
    const sceneEnd = scene.firstBlock + scene.blockCount
    let firstVisibleBlockId: BlockId | null = null
    let firstVisibleBlockIndex = -1
    const speakers = new Set<number>()

    for (let i = 0; i < resolved.blockCount; i++) {
      const resolvedBlock = resolved.blocks[i]
      if (resolvedBlock === undefined) continue
      if (resolvedBlock.source < sceneStart || resolvedBlock.source >= sceneEnd) continue
      if (firstVisibleBlockId === null) {
        firstVisibleBlockId = resolvedBlock.id
        firstVisibleBlockIndex = i
      }
      if (resolvedBlock.speaker >= 0) speakers.add(resolvedBlock.speaker)
    }

    if (firstVisibleBlockId === null) continue
    const participantSpeakers = Array.from(speakers).sort((a, b) => a - b)
    const pov = scene.pov ?? null
    const povLabel =
      pov !== null ? (labels.speakers?.[pov] ?? `#${pov}`) : null
    const moodLabel =
      labels.moods?.[scene.mood] ?? chapter.strings[scene.mood] ?? ''
    const participantLabels = participantSpeakers.map(
      (idx) => labels.speakers?.[idx] ?? `#${idx}`,
    )

    entries.push({
      sceneId: scene.id,
      firstVisibleBlockId,
      firstVisibleBlockIndex,
      pov,
      povLabel,
      mood: scene.mood,
      moodLabel,
      pace: scene.pace,
      themes: scene.themes,
      participantSpeakers,
      participantLabels,
    })
  }
  return entries
}
