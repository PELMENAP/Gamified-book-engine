import { LAYER_ORDER } from '@gbe/format'
import type { Block, CompiledChapter, Mod, ReaderSnapshot, ResolvedBlock, ResolvedChapter, ResolvedRun } from '@gbe/format'
import { evaluate } from './expr-eval.ts'

export interface ResolvedGlossaryForm {
  word: string
  gloss: string
  stages: readonly string[]
}

export interface ResolvedGlossaryEntry {
  forms: readonly ResolvedGlossaryForm[]
}

export interface ResolvedGlossaryTable {
  entries: readonly ResolvedGlossaryEntry[]
}

export type ChapterTranslations = ReadonlyMap<string, ReadonlyMap<string, readonly string[]>>

interface ActiveMod {
  mod: Mod
  layerRank: number
  order: number
}

interface WorkBlock {
  block: Block
  source: number
  originId: string
}

interface PendingRun {
  text: string
  word: number
  tempo: boolean
}

const LAYER_RANK = new Map<string, number>()
for (let i = 0; i < LAYER_ORDER.length; i++) {
  const layer = LAYER_ORDER[i]
  if (layer !== undefined) LAYER_RANK.set(layer, i)
}

const ACTIVE_MODS: ActiveMod[] = []
const WORK_BLOCKS: WorkBlock[] = []
const MATCH_RUNS: number[] = []
const PENDING_RUNS: PendingRun[] = []

function compareActiveMods(a: ActiveMod, b: ActiveMod): number {
  if (a.layerRank !== b.layerRank) return a.layerRank - b.layerRank
  if (a.mod.priority !== b.mod.priority) return a.mod.priority - b.mod.priority
  return a.order - b.order
}

function evalRef(chapter: CompiledChapter, snapshot: ReaderSnapshot, ref: number | undefined): boolean {
  if (ref === undefined) return true
  const program = chapter.exprs[ref]
  if (program === undefined) return false
  return evaluate(program, snapshot, chapter.strings)
}

function collapseSpaces(input: string, prevWasSpace: boolean): { text: string; lastWasSpace: boolean } {
  let out = ''
  let space = prevWasSpace
  for (let i = 0; i < input.length; i++) {
    const ch = input.charAt(i)
    if (ch === ' ') {
      if (!space) out += ch
      space = true
    } else {
      out += ch
      space = false
    }
  }
  return { text: out, lastWasSpace: space }
}

function trimLeadingHorizontal(input: string): string {
  let start = 0
  while (start < input.length) {
    const ch = input.charAt(start)
    if (ch !== ' ' && ch !== '\t') break
    start++
  }
  return start === 0 ? input : input.slice(start)
}

function trimTrailingHorizontal(input: string): string {
  let end = input.length
  while (end > 0) {
    const ch = input.charAt(end - 1)
    if (ch !== ' ' && ch !== '\t') break
    end--
  }
  return end === input.length ? input : input.slice(0, end)
}

function isWhitespaceOnly(input: string): boolean {
  for (let i = 0; i < input.length; i++) {
    const ch = input.charAt(i)
    if (ch !== ' ' && ch !== '\t' && ch !== '\r' && ch !== '\n') return false
  }
  return true
}

function findTargetIndex(targetId: string): number {
  for (let i = 0; i < WORK_BLOCKS.length; i++) {
    const entry = WORK_BLOCKS[i]
    if (entry !== undefined && (entry.block.id === targetId || entry.originId === targetId)) return i
  }
  return -1
}

function writeRun(out: ResolvedChapter, index: number, text: string, word: number, tempo: boolean): void {
  const existing = out.runs[index]
  if (existing !== undefined) {
    existing.text = text
    existing.word = word
    existing.tempo = tempo
    existing.ghost = false
  } else {
    const created: ResolvedRun = { text, word, tempo, ghost: false }
    out.runs.push(created)
  }
}

function writeBlock(
  out: ResolvedChapter,
  index: number,
  block: Block,
  source: number,
  runStart: number,
  runCount: number,
): void {
  const speaker = block.speaker ?? -1
  const existing = out.blocks[index]
  if (existing !== undefined) {
    existing.id = block.id
    existing.source = source
    existing.kind = block.kind
    existing.core = block.core
    existing.speaker = speaker
    existing.runStart = runStart
    existing.runCount = runCount
  } else {
    const created: ResolvedBlock = {
      id: block.id,
      source,
      kind: block.kind,
      core: block.core,
      speaker,
      runStart,
      runCount,
    }
    out.blocks.push(created)
  }
}

export function createResolvedChapter(): ResolvedChapter {
  return {
    chapterId: '',
    blocks: [],
    runs: [],
    blockCount: 0,
    runCount: 0,
    rootClasses: [],
    cues: [],
  }
}

export function resolve(
  chapter: CompiledChapter,
  snapshot: ReaderSnapshot,
  out: ResolvedChapter,
  glossary?: ResolvedGlossaryTable,
  translations?: ChapterTranslations,
): void {
  const localized = translations?.get(snapshot.locale)
  WORK_BLOCKS.length = 0
  for (let i = 0; i < chapter.blocks.length; i++) {
    const block = chapter.blocks[i]
    if (block !== undefined) WORK_BLOCKS.push({ block, source: i, originId: block.id })
  }

  ACTIVE_MODS.length = 0
  for (let i = 0; i < chapter.mods.length; i++) {
    const mod = chapter.mods[i]
    if (mod === undefined) continue
    if (!evalRef(chapter, snapshot, mod.when)) continue
    const rank = LAYER_RANK.get(mod.layer)
    if (rank === undefined) continue
    ACTIVE_MODS.push({ mod, layerRank: rank, order: i })
  }
  ACTIVE_MODS.sort(compareActiveMods)

  for (let i = 0; i < ACTIVE_MODS.length; i++) {
    const active = ACTIVE_MODS[i]
    if (active === undefined) continue
    const mod = active.mod
    const targetIdx = findTargetIndex(mod.target)
    if (targetIdx < 0) continue
    const targetEntry = WORK_BLOCKS[targetIdx]
    if (targetEntry === undefined) continue
    const target = targetEntry.block

    if (target.core && mod.layer === 'time') continue

    if (mod.op === 'remove') {
      if (target.core) continue
      WORK_BLOCKS.splice(targetIdx, 1)
      continue
    }

    const modBlocks = mod.blocks
    if (modBlocks === undefined || modBlocks.length === 0) continue

    if (mod.op === 'replace') {
      if (target.core) {
        let allCore = true
        for (let j = 0; j < modBlocks.length; j++) {
          if (modBlocks[j]?.core !== true) {
            allCore = false
            break
          }
        }
        if (!allCore) continue
      }
      const replacements: WorkBlock[] = []
      for (let j = 0; j < modBlocks.length; j++) {
        const block = modBlocks[j]
        if (block !== undefined) replacements.push({ block, source: targetEntry.source, originId: targetEntry.originId })
      }
      WORK_BLOCKS.splice(targetIdx, 1, ...replacements)
    } else if (mod.op === 'before') {
      const inserted: WorkBlock[] = []
      for (let j = 0; j < modBlocks.length; j++) {
        const block = modBlocks[j]
        if (block !== undefined) inserted.push({ block, source: targetEntry.source, originId: block.id })
      }
      WORK_BLOCKS.splice(targetIdx, 0, ...inserted)
    } else if (mod.op === 'after') {
      const inserted: WorkBlock[] = []
      for (let j = 0; j < modBlocks.length; j++) {
        const block = modBlocks[j]
        if (block !== undefined) inserted.push({ block, source: targetEntry.source, originId: block.id })
      }
      WORK_BLOCKS.splice(targetIdx + 1, 0, ...inserted)
    }
  }

  let blockCount = 0
  let runCount = 0

  for (let i = 0; i < WORK_BLOCKS.length; i++) {
    const entry = WORK_BLOCKS[i]
    if (entry === undefined) continue
    const block = entry.block

    MATCH_RUNS.length = 0
    let maxStage = -1
    for (let j = 0; j < block.runs.length; j++) {
      const run = block.runs[j]
      if (run === undefined) continue
      if (!evalRef(chapter, snapshot, run.when)) continue
      MATCH_RUNS.push(j)
      if (run.decayStage !== undefined && run.decayStage > maxStage) {
        maxStage = run.decayStage
      }
    }

    const rawStage = snapshot.decayStages[block.index] ?? 0
    const clampedStage = maxStage < 0 ? 0 : rawStage < 0 ? 0 : rawStage > maxStage ? maxStage : rawStage

    PENDING_RUNS.length = 0
    const translated = localized?.get(block.id)
    let prevWasSpace = false
    let started = false

    for (let j = 0; j < MATCH_RUNS.length; j++) {
      const sourceIndex = MATCH_RUNS[j]
      if (sourceIndex === undefined) continue
      const run = block.runs[sourceIndex]
      if (run === undefined) continue
      if (run.decayStage !== undefined && run.decayStage !== clampedStage) continue
      const substitution = translated?.length === block.runs.length ? translated[sourceIndex] : undefined
      let rawText = substitution ?? chapter.strings[run.text]
      if (rawText === undefined || rawText.length === 0) continue
      if (substitution === undefined && glossary !== undefined && run.word !== undefined && run.wordForm !== undefined) {
        const form = glossary.entries[run.word]?.forms[run.wordForm]
        if (form !== undefined && form.stages.length > 0) {
          const stageIdx =
            snapshot.glossaryStage < 0
              ? 0
              : snapshot.glossaryStage >= form.stages.length
                ? form.stages.length - 1
                : snapshot.glossaryStage
          const display = form.stages[stageIdx]
          if (display !== undefined) rawText = display
        }
      }

      const collapsed = collapseSpaces(rawText, prevWasSpace)
      let text = collapsed.text
      prevWasSpace = collapsed.lastWasSpace
      if (!started) {
        text = trimLeadingHorizontal(text)
        if (text.length === 0) {
          prevWasSpace = false
          continue
        }
        started = true
      }
      if (text.length > 0) {
        PENDING_RUNS.push({ text, word: run.word ?? -1, tempo: run.tempo === 'word' })
      }
    }

    while (PENDING_RUNS.length > 0) {
      const last = PENDING_RUNS[PENDING_RUNS.length - 1]
      if (last === undefined) break
      const trimmed = trimTrailingHorizontal(last.text)
      if (trimmed.length === 0) {
        PENDING_RUNS.pop()
      } else {
        last.text = trimmed
        break
      }
    }

    let hasVisibleText = false
    for (let j = 0; j < PENDING_RUNS.length; j++) {
      const item = PENDING_RUNS[j]
      if (item !== undefined && !isWhitespaceOnly(item.text)) {
        hasVisibleText = true
        break
      }
    }
    if (!hasVisibleText) continue

    const runStart = runCount
    for (let j = 0; j < PENDING_RUNS.length; j++) {
      const item = PENDING_RUNS[j]
      if (item === undefined) continue
      writeRun(out, runCount, item.text, item.word, item.tempo)
      runCount++
    }
    writeBlock(out, blockCount, block, entry.source, runStart, runCount - runStart)
    blockCount++
  }

  out.blocks.length = blockCount
  out.runs.length = runCount
  out.blockCount = blockCount
  out.runCount = runCount
  out.chapterId = chapter.chapterId
  out.rootClasses.length = 0
  out.cues.length = 0
  for (let i = 0; i < chapter.cues.length; i++) {
    const cue = chapter.cues[i]
    if (cue !== undefined) out.cues.push(cue)
  }
}
