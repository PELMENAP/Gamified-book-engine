import {
  COPY_THRESHOLD_CHARS, LOG_FLAG_COPY, LOG_FLAG_RETURN, LOG_FLAG_SEEN, LOG_IDLE_FACTOR, LOG_MIN_WORDS_FOR_SPEED,
  LOG_SIGNAL_CLAMP, LOG_TICK_MS, type CompiledChapter, type ResolvedChapter,
} from '@gbe/format'
import type { ChapterVisit } from './visits.ts'

const INITIAL_WPM = 200
const WINDOW_LENGTH = 9
const MS_PER_MINUTE = 60000
const THEME_BITS = 32
const MAX_DWELL = 0xffffffff
const WHITESPACE = /\s/u

function visibleWords(resolved: ResolvedChapter, visit: ChapterVisit) {
  const counts = new Uint32Array(visit.log.dwellMs.length)
  for (let i = 0; i < resolved.blockCount; i++) {
    const block = resolved.blocks[i]
    if (!block) continue
    const index = visit.indices.get(block.id)
    if (index === undefined) continue
    let words = 0
    let ongoing = false
    for (let j = block.runStart; j < block.runStart + block.runCount; j++) {
      const run = resolved.runs[j]
      if (!run || run.ghost) continue
      for (let k = 0; k < run.text.length; k++) {
        const word = !WHITESPACE.test(run.text.charAt(k))
        if (word && !ongoing) words++
        ongoing = word
      }
    }
    counts[index] = words
  }
  return counts
}

function aggregate(chapter: CompiledChapter, visit: ChapterVisit, words: Uint32Array, wpm: number) {
  const counts = new Uint32Array(THEME_BITS)
  const signals = new Float64Array(THEME_BITS)
  const revisits = new Uint32Array(THEME_BITS)
  const { dwellMs, flags } = visit.log
  function add(id: string, themes: number) {
    const index = visit.indices.get(id)
    if (index === undefined || !themes) return
    const count = words[index] ?? 0
    const dwell = dwellMs[index] ?? 0
    const mask = flags[index] ?? 0
    if (!(mask & LOG_FLAG_SEEN) || !count || !dwell) return
    const expected = count * MS_PER_MINUTE / wpm
    const signal = Math.max(-LOG_SIGNAL_CLAMP, Math.min(LOG_SIGNAL_CLAMP, Math.log(dwell / expected)))
    for (let bit = 0; bit < THEME_BITS; bit++) {
      if (!(themes & (1 << bit))) continue
      counts[bit] = (counts[bit] ?? 0) + 1
      signals[bit] = (signals[bit] ?? 0) + signal
      if (mask & LOG_FLAG_RETURN) revisits[bit] = (revisits[bit] ?? 0) + 1
    }
  }
  for (const block of chapter.blocks) add(block.id, block.themes)
  for (const mod of chapter.mods) if (mod.blocks) for (const block of mod.blocks) add(block.id, block.themes)
  return { counts, signals, revisits }
}

export function summarizeReading(
  chapter: CompiledChapter, resolved: ResolvedChapter, visit: ChapterVisit, wpm = INITIAL_WPM,
) {
  return aggregate(chapter, visit, visibleWords(resolved, visit), wpm > 0 && Number.isFinite(wpm) ? wpm : INITIAL_WPM)
}

export function createReadingTelemetry(chapter: CompiledChapter, resolved: ResolvedChapter, visit: ChapterVisit) {
  const words = visibleWords(resolved, visit)
  const samples = new Float64Array(WINDOW_LENGTH)
  const sorted = new Float64Array(WINDOW_LENGTH)
  let next = 0
  let size = 0
  let speed = INITIAL_WPM
  let primary = -1
  let duration = 0

  function pause() {
    const count = words[primary] ?? 0
    if (count >= LOG_MIN_WORDS_FOR_SPEED && duration > 0) {
      samples[next] = count * MS_PER_MINUTE / duration
      next = (next + 1) % WINDOW_LENGTH
      size = Math.min(size + 1, WINDOW_LENGTH)
      sorted.set(samples)
      sorted.sort()
      const middle = WINDOW_LENGTH - 1 - (size >> 1)
      speed = sorted[middle] ?? INITIAL_WPM
      if (!(size & 1)) speed = (speed + (sorted[middle + 1] ?? speed)) / 2
    }
    primary = -1
    duration = 0
  }

  function tick(id: string | null, elapsedMs: number, idleMs: number): boolean {
    const index = id === null ? -1 : visit.indices.get(id) ?? -1
    if (index !== primary) pause()
    const count = words[index] ?? 0
    if (!count || !id || !Number.isFinite(elapsedMs) || !Number.isFinite(idleMs) || elapsedMs <= 0 || idleMs < 0) return false
    const elapsed = Math.min(LOG_TICK_MS, elapsedMs)
    const limit = LOG_IDLE_FACTOR * count * MS_PER_MINUTE / speed
    const credit = Math.round(elapsed - Math.max(0, idleMs - limit))
    if (credit <= 0) return false
    primary = index
    duration += credit
    visit.see(id)
    const before = visit.log.dwellMs[index] ?? 0
    visit.log.dwellMs[index] = Math.min(MAX_DWELL, before + credit)
    return before < MAX_DWELL
  }

  function noteCopy(id: string, chars: number): boolean {
    if (!Number.isSafeInteger(chars) || chars < COPY_THRESHOLD_CHARS) return false
    const index = visit.indices.get(id)
    if (index === undefined || !words[index]) return false
    const previous = visit.log.flags[index] ?? 0
    if (previous & LOG_FLAG_COPY) return false
    visit.log.flags[index] = previous | LOG_FLAG_COPY
    return true
  }

  return {
    tick, pause, noteCopy,
    speed: () => speed,
    summarize: () => aggregate(chapter, visit, words, speed),
  }
}
