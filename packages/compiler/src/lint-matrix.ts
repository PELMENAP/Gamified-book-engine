import { createResolvedChapter, resolve } from '@gbe/core'
import type { ResolvedGlossaryTable } from '@gbe/core'
import {
  LAW_UNSET,
  MAX_ACTIVE_CARDS,
  MAX_CARDS,
  OP_CARD,
  OP_COUNT,
  OP_LAW_EQ,
  OP_OPERANDS,
  OP_TIME_NIGHT,
  SEASON_WINTER,
} from '@gbe/format'
import type { CompiledChapter, DeckSource, LawSource, ReaderSnapshot, ResolvedChapter } from '@gbe/format'
import { checkResolvedVariant, countWordsInText, textOfResolvedBlock } from './lint-text.ts'
import { addUniqueDiagnostic, defaultPosition } from './lint-types.ts'
import type { CardCostEntry, ChapterSourceMap, LintDiagnostic, MatrixStats } from './lint-types.ts'

export const MAX_MATRIX_VARIANTS = 4096

export interface MatrixLintOptions {
  chapter: CompiledChapter
  deck: DeckSource
  laws: readonly LawSource[]
  defaultLocale: string
  glossary?: ResolvedGlossaryTable
  sourceMap?: ChapterSourceMap
  maxVariants?: number
}

export interface MatrixLintResult {
  stats: MatrixStats
  cardCosts: CardCostEntry[]
}

interface MatrixAxes {
  cards: Set<number>
  laws: Set<number>
  usesNight: boolean
  maxDecay: number
  decayLength: number
}

function scanMatrixAxes(chapter: CompiledChapter): MatrixAxes {
  const cards = new Set<number>()
  const laws = new Set<number>()
  let usesNight = false

  for (const expr of chapter.exprs) {
    let ip = 0
    while (ip < expr.length) {
      const op = expr[ip]
      ip++
      if (op === undefined || op <= 0 || op >= OP_COUNT) break
      const operands = OP_OPERANDS[op] ?? 0
      if (ip + operands > expr.length) break
      if (op === OP_CARD) {
        const cardIndex = expr[ip]
        if (cardIndex !== undefined && cardIndex >= 0 && cardIndex < MAX_CARDS) cards.add(cardIndex)
      } else if (op === OP_LAW_EQ) {
        const lawIndex = expr[ip]
        if (lawIndex !== undefined && lawIndex >= 0) laws.add(lawIndex)
      } else if (op === OP_TIME_NIGHT) {
        usesNight = true
      }
      ip += operands
    }
  }

  let maxDecay = 0
  let maxBlockIndex = -1
  for (const block of chapter.blocks) {
    if (block.index > maxBlockIndex) maxBlockIndex = block.index
    for (const run of block.runs) {
      if (run.decayStage !== undefined && run.decayStage > maxDecay) maxDecay = run.decayStage
    }
  }
  for (const mod of chapter.mods) {
    for (const block of mod.blocks ?? []) {
      if (block.index > maxBlockIndex) maxBlockIndex = block.index
      for (const run of block.runs) {
        if (run.decayStage !== undefined && run.decayStage > maxDecay) maxDecay = run.decayStage
      }
    }
  }

  return { cards, laws, usesNight, maxDecay, decayLength: Math.max(maxBlockIndex + 1, 1) }
}

function enumerateValidCardMasks(
  cardIndices: readonly number[],
  excludeMasks: ReadonlyMap<number, number>,
  maxActive: number,
): { masks: number[]; skippedExcluded: number } {
  const masks: number[] = []
  let skippedExcluded = 0

  const visit = (start: number, count: number, mask: number): void => {
    masks.push(mask)
    if (count >= maxActive) return
    for (let i = start; i < cardIndices.length; i++) {
      const idx = cardIndices[i]
      if (idx === undefined || idx < 0 || idx >= MAX_CARDS) continue
      const excluded = excludeMasks.get(idx) ?? 0
      if ((mask & excluded) !== 0) {
        skippedExcluded++
        continue
      }
      visit(i + 1, count + 1, mask | (1 << idx))
    }
  }

  visit(0, 0, 0)
  return { masks, skippedExcluded }
}

function totalWordsByBlock(resolved: ResolvedChapter): Map<string, number> {
  const map = new Map<string, number>()
  for (let i = 0; i < resolved.blockCount; i++) {
    const block = resolved.blocks[i]
    if (block === undefined) continue
    map.set(block.id, (map.get(block.id) ?? 0) + countWordsInText(textOfResolvedBlock(resolved, i)))
  }
  return map
}

function buildExcludeMasks(deck: DeckSource): Map<number, number> {
  const indexById = new Map<string, number>()
  for (let i = 0; i < deck.cards.length; i++) {
    const card = deck.cards[i]
    if (card !== undefined) indexById.set(card.id, i)
  }
  const masks = new Map<number, number>()
  for (let i = 0; i < deck.cards.length; i++) {
    const card = deck.cards[i]
    if (card === undefined) continue
    let mask = 0
    for (const target of card.excludes) {
      const targetIdx = indexById.get(target)
      if (targetIdx !== undefined && targetIdx >= 0 && targetIdx < MAX_CARDS) mask |= 1 << targetIdx
    }
    masks.set(i, mask)
  }
  return masks
}

function formatVariantLabel(cardsMask: number, deck: DeckSource, laws: Uint8Array, decay: number, night: boolean): string {
  const active: string[] = []
  for (let i = 0; i < deck.cards.length && i < MAX_CARDS; i++) {
    if ((cardsMask & (1 << i)) !== 0) active.push(deck.cards[i]?.id ?? String(i))
  }
  const lawText = Array.from(laws).join(',')
  return `cards=[${active.join(',')}] laws=[${lawText}] decay=${decay} night=${night ? '1' : '0'}`
}

export function runMatrixLint(
  options: MatrixLintOptions,
  seen: Set<string>,
  diagnostics: LintDiagnostic[],
): MatrixLintResult {
  const startMs = performance.now()
  const { chapter, deck, laws, glossary, sourceMap } = options
  const cap = options.maxVariants ?? MAX_MATRIX_VARIANTS
  const axes = scanMatrixAxes(chapter)
  const excludeMasks = buildExcludeMasks(deck)

  const textCardIndices: number[] = []
  const activeCardIndices: number[] = []
  for (let i = 0; i < deck.cards.length && i < MAX_CARDS; i++) {
    const card = deck.cards[i]
    if (card === undefined || !card.affectsText) continue
    textCardIndices.push(i)
    if (axes.cards.has(i)) activeCardIndices.push(i)
  }

  const allCardSets = enumerateValidCardMasks(textCardIndices, excludeMasks, MAX_ACTIVE_CARDS)
  const cardSets = enumerateValidCardMasks(activeCardIndices, excludeMasks, MAX_ACTIVE_CARDS)

  const lawDomains: number[][] = []
  let theoreticalLaws = 1
  for (let i = 0; i < laws.length; i++) {
    const law = laws[i]
    if (law === undefined) continue
    const count = Math.max(law.values.length, 1)
    theoreticalLaws *= count
    if (axes.laws.has(i)) {
      const domain: number[] = []
      for (let v = 1; v <= law.values.length; v++) domain.push(v)
      lawDomains.push(domain.length > 0 ? domain : [LAW_UNSET])
    } else {
      lawDomains.push([LAW_UNSET])
    }
  }

  const decayValues = axes.maxDecay > 0 ? [0, axes.maxDecay] : [0]
  const nightValues = axes.usesNight ? [false, true] : [false]
  const theoreticalVariants = allCardSets.masks.length * theoreticalLaws * decayValues.length * nightValues.length

  const snapshot: ReaderSnapshot = {
    cards: 0,
    laws: new Uint8Array(laws.length),
    time: { night: false, season: SEASON_WINTER },
    runN: 1,
    locale: options.defaultLocale,
    decayStages: new Uint8Array(axes.decayLength),
    seen: new Set(),
    marked: new Set(),
    facts: new Map(),
    copied: new Set(),
    glossaryStage: 0,
  }
  const out = createResolvedChapter()

  let variantsChecked = 0
  let capped = false

  const lawCombos: number[][] = [[]]
  for (const domain of lawDomains) {
    const next: number[][] = []
    for (const combo of lawCombos) {
      for (const value of domain) next.push([...combo, value])
    }
    lawCombos.length = 0
    for (const combo of next) lawCombos.push(combo)
    if (lawCombos.length > cap) {
      lawCombos.length = cap
      capped = true
      break
    }
  }

  snapshot.cards = 0
  snapshot.laws.fill(LAW_UNSET)
  snapshot.decayStages.fill(0)
  snapshot.time.night = false
  resolve(chapter, snapshot, out, glossary)
  const baselineWords = totalWordsByBlock(out)
  checkResolvedVariant(chapter, sourceMap, out, 'baseline', seen, diagnostics)

  outer: for (let ci = 0; ci < cardSets.masks.length; ci++) {
    const mask = cardSets.masks[ci] ?? 0
    for (let li = 0; li < lawCombos.length; li++) {
      const combo = lawCombos[li] ?? []
      for (let di = 0; di < decayValues.length; di++) {
        const decay = decayValues[di] ?? 0
        for (let ni = 0; ni < nightValues.length; ni++) {
          const night = nightValues[ni] ?? false
          if (variantsChecked >= cap) {
            capped = true
            break outer
          }
          snapshot.cards = mask
          for (let k = 0; k < laws.length; k++) snapshot.laws[k] = combo[k] ?? LAW_UNSET
          snapshot.decayStages.fill(decay)
          snapshot.time.night = night
          resolve(chapter, snapshot, out, glossary)
          const label = formatVariantLabel(mask, deck, snapshot.laws, decay, night)
          checkResolvedVariant(chapter, sourceMap, out, label, seen, diagnostics)
          variantsChecked++
        }
      }
    }
  }

  if (capped) {
    addUniqueDiagnostic(seen, diagnostics, {
      severity: 'warning',
      code: 'matrix-cap',
      message: `global matrix capped at ${cap} variants (theoretical ${theoreticalVariants})`,
      pos: defaultPosition(chapter.chapterId),
    })
  }

  const cardCosts: CardCostEntry[] = []
  snapshot.laws.fill(LAW_UNSET)
  snapshot.decayStages.fill(0)
  snapshot.time.night = false
  for (const cardIdx of textCardIndices) {
    const card = deck.cards[cardIdx]
    if (card === undefined) continue
    snapshot.cards = 1 << cardIdx
    resolve(chapter, snapshot, out, glossary)
    const variantWords = totalWordsByBlock(out)
    let addedWords = 0
    let removedWords = 0
    const allIds = new Set<string>([...baselineWords.keys(), ...variantWords.keys()])
    for (const id of allIds) {
      const delta = (variantWords.get(id) ?? 0) - (baselineWords.get(id) ?? 0)
      if (delta > 0) addedWords += delta
      else if (delta < 0) removedWords += -delta
    }
    cardCosts.push({
      cardId: card.id,
      addedWords,
      removedWords,
      netWords: addedWords - removedWords,
      covered: addedWords > 0 || removedWords > 0,
    })
  }

  return {
    stats: {
      theoreticalVariants,
      variantsChecked,
      skippedExcluded: allCardSets.skippedExcluded,
      durationMs: Math.round((performance.now() - startMs) * 100) / 100,
    },
    cardCosts,
  }
}
