import { LOG_FLAG_RETURN, LOG_FLAG_SEEN } from '@gbe/format'
import type { ChapterLog, CompiledChapter, ReaderSnapshot, SaveFile } from '@gbe/format'
import { decodeChapterLog, encodeChapterLog } from './save-log.ts'
import { createResolvedChapter, resolve, type ChapterTranslations, type ResolvedGlossaryTable } from './resolve.ts'

export interface ChapterVisit {
  log: ChapterLog
  stages: Uint8Array
  indices: ReadonlyMap<string, number>
  see(id: string): boolean
  saveInto(save: SaveFile): SaveFile
}

function wasRead(save: SaveFile, id: string): boolean {
  const prior = save.chapters.find(entry => entry.chapter === id)
  if (!prior) return false
  return decodeChapterLog(prior).log?.flags.some(value => (value & LOG_FLAG_SEEN) !== 0) ?? false
}

export function createChapterVisit(chapter: CompiledChapter, save: SaveFile): ChapterVisit {
  const ids = chapter.blocks.map(block => block.id)
  for (const mod of chapter.mods) {
    if (mod.blocks) for (const block of mod.blocks) ids.push(block.id)
  }
  const indices = new Map(ids.map((id, i) => [id, i]))
  const log: ChapterLog = {
    dwellMs: new Uint32Array(ids.length),
    visits: new Uint8Array(ids.length),
    flags: new Uint8Array(ids.length),
    decayStage: new Uint8Array(ids.length),
  }
  const prior = save.settings.log && save.chapters.find(entry => entry.chapter === chapter.chapterId)
  if (prior) {
    const { log: old } = decodeChapterLog(prior)
    if (old) prior.blocks.forEach((id, i) => {
      const index = indices.get(id)
      if (index === undefined) return
      log.dwellMs[index] = old.dwellMs[i] ?? 0
      log.visits[index] = old.visits[i] ?? 0
      log.flags[index] = old.flags[i] ?? 0
      log.decayStage[index] = old.decayStage[i] ?? 0
    })
  }
  const shown = new Uint8Array(ids.length)
  const stages = log.decayStage.slice()
  const milestones = new Map<string, boolean>()
  for (const scene of chapter.scenes) {
    const rule = scene.decay
    if (rule.kind === 'none') continue
    if (rule.kind === 'chapter' && !milestones.has(rule.chapter)) {
      milestones.set(rule.chapter, wasRead(save, rule.chapter))
    }
    const end = Math.min(chapter.blocks.length, scene.firstBlock + scene.blockCount)
    for (let i = scene.firstBlock; i < end; i++) {
      const visits = log.visits[i] ?? 0
      const block = chapter.blocks[i]
      if (!block || !visits) continue
      const previous = log.decayStage[i] ?? 0
      const target = rule.kind === 'visits'
        ? Math.floor(visits / Math.max(1, rule.step))
        : milestones.get(rule.chapter) ? 1 : 0
      if (target <= previous || previous === 255) continue
      if (block.runs.some(run => run.decayStage === previous + 1)) stages[i] = previous + 1
    }
  }

  return {
    log, stages, indices,
    see(id) {
      const index = indices.get(id)
      if (index === undefined || shown[index]) return false
      shown[index] = 1
      const visits = log.visits[index] ?? 0
      log.flags[index] = (log.flags[index] ?? 0) | LOG_FLAG_SEEN | (visits > 0 ? LOG_FLAG_RETURN : 0)
      log.visits[index] = Math.min(255, visits + 1)
      log.decayStage[index] = stages[index] ?? 0
      return true
    },
    saveInto(current) {
      if (!current.settings.log) return current
      const record = encodeChapterLog(chapter.chapterId, chapter.contentVersion, ids, log)
      const chapters = current.chapters.slice()
      const index = chapters.findIndex(item => item.chapter === chapter.chapterId)
      if (index < 0) chapters.push(record)
      else chapters[index] = record
      return { ...current, chapters }
    },
  }
}

function textOf(runs: readonly { text: string }[], first: number, count: number) {
  let text = ''
  for (let i = first; i < first + count; i++) text += runs[i]?.text ?? ''
  return text
}

export function resolveReading(
  chapter: CompiledChapter, snapshot: ReaderSnapshot, recall: boolean, glossary?: ResolvedGlossaryTable,
  translations?: ChapterTranslations,
) {
  const current = createResolvedChapter()
  resolve(chapter, snapshot, current, glossary, translations)
  if (!recall || !snapshot.decayStages.some(stage => stage > 0)) return current
  const previous = createResolvedChapter()
  const decayStages = snapshot.decayStages.map(stage => Math.max(0, stage - 1))
  resolve(chapter, { ...snapshot, decayStages }, previous, glossary, translations)
  const before = new Map(previous.blocks.map(block => [block.id, block]))
  const runs = current.runs
  current.runs = []
  for (const block of current.blocks) {
    const start = block.runStart
    block.runStart = current.runs.length
    for (let i = start; i < start + block.runCount; i++) {
      const run = runs[i]
      if (run) current.runs.push(run)
    }
    const prior = before.get(block.id)
    if (!prior || !snapshot.decayStages[block.source]) continue
    const text = textOf(previous.runs, prior.runStart, prior.runCount)
    if (!text || text === textOf(runs, start, block.runCount)) continue
    current.runs.push({ text, ghost: true, word: -1, tempo: false })
    block.runCount++
  }
  current.runCount = current.runs.length
  return current
}

export function seenVersions(
  chapter: CompiledChapter, snapshot: ReaderSnapshot, visit: ChapterVisit, id: string,
  glossary?: ResolvedGlossaryTable,
  translations?: ChapterTranslations,
): string[] {
  const index = visit.indices.get(id)
  if (index === undefined || !visit.log.visits[index]) return []
  const latest = visit.log.decayStage[index] ?? 0
  if (!latest) return []
  const versions: string[] = []
  const decayStages = snapshot.decayStages.slice()
  const output = createResolvedChapter()
  for (let stage = 0; stage <= latest; stage++) {
    decayStages[index] = stage
    resolve(chapter, { ...snapshot, decayStages }, output, glossary, translations)
    const block = output.blocks.find(item => item.id === id)
    if (!block) continue
    const text = textOf(output.runs, block.runStart, block.runCount)
    if (text && text !== versions.at(-1)) versions.push(text)
  }
  return versions
}
