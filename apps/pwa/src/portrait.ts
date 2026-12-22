import { decodeChapterLog } from '@gbe/core'
import {
  LOG_FLAG_COPY,
  LOG_FLAG_HIGHLIGHT,
  LOG_FLAG_NOTE_OPENED,
  LOG_FLAG_RETURN,
  LOG_FLAG_SEEN,
  LOG_MIN_THEME_SAMPLE,
} from '@gbe/format'
import type { ChapterLog, CompiledChapter, PortraitClaim, ReaderPortrait, SaveFile } from '@gbe/format'
import type { PwaMeta } from './ir-decode.ts'

const FLAGS = {
  seen: LOG_FLAG_SEEN,
  revisits: LOG_FLAG_RETURN,
  highlights: LOG_FLAG_HIGHLIGHT,
  copies: LOG_FLAG_COPY,
  notes: LOG_FLAG_NOTE_OPENED,
}

function observations(chapter: CompiledChapter, save: SaveFile, log: ChapterLog) {
  const seen = new Map<string, Map<string, number>>()
  function collect(id: string, ids: string[], flags: Uint8Array) {
    const observations = new Map<string, number>()
    for (const [index, block] of ids.entries()) {
      const mask = flags[index] ?? 0
      if (mask & LOG_FLAG_SEEN) observations.set(block, mask)
    }
    seen.set(id, observations)
  }
  for (const entry of save.chapters) {
    if (entry.chapter === chapter.chapterId) continue
    const prior = decodeChapterLog(entry).log
    if (prior) collect(entry.chapter, entry.blocks, prior.flags)
  }
  const active = chapter.blocks.map(block => block.id)
  for (const mod of chapter.mods) {
    for (const block of mod.blocks ?? []) active.push(block.id)
  }
  collect(chapter.chapterId, active, log.flags)
  return seen
}

function eligible(value: number, claim: PortraitClaim) {
  const { threshold } = claim
  switch (claim.operator) {
    case '==': return value === threshold
    case '>=': return value >= threshold
    case '<=': return value <= threshold
    case '>': return value > threshold
    case '<': return value < threshold
  }
}

function select(portrait: ReaderPortrait, chapter: CompiledChapter, save: SaveFile, log: ChapterLog) {
  if (!save.settings.log) return []
  const seen = observations(chapter, save, log)
  const counts = new Map<string, Record<PortraitClaim['stat'], number>>()
  for (const theme of portrait.themes) {
    const totals = { seen: 0, revisits: 0, highlights: 0, copies: 0, notes: 0 }
    for (const group of theme.chapters) {
      const observed = seen.get(group.chapter)
      if (!observed) continue
      for (const block of group.blocks) {
        const mask = observed.get(block)
        if (mask === undefined) continue
        totals.seen++
        if (mask & FLAGS.revisits) totals.revisits++
        if (mask & FLAGS.highlights) totals.highlights++
        if (mask & FLAGS.copies) totals.copies++
        if (mask & FLAGS.notes) totals.notes++
      }
    }
    if (totals.seen >= LOG_MIN_THEME_SAMPLE) counts.set(theme.id, totals)
  }
  const selected: { text: string; reject: string }[] = []
  for (const claim of portrait.claims) {
    const value = counts.get(claim.theme)?.[claim.stat]
    if (value === undefined || !eligible(value, claim)) continue
    const token = `{stat.${claim.theme}.${claim.stat}}`
    selected.push({
      text: claim.text.replaceAll(token, String(value)),
      reject: claim.reject.replaceAll(token, String(value)),
    })
  }
  return selected
}

function appendProse(host: HTMLElement, text: string) {
  for (const paragraph of text.split('\n\n')) {
    const node = document.createElement('p')
    node.appendChild(document.createTextNode(paragraph))
    host.appendChild(node)
  }
}

export function renderPortrait(
  host: HTMLElement, chapter: CompiledChapter, meta: PwaMeta, save: SaveFile, log: ChapterLog,
): void {
  const portrait = meta.portrait
  if (!portrait || chapter.chapterId !== meta.chapterId || save.bookId !== meta.bookId) return
  const selected = select(portrait, chapter, save, log)
  const section = document.createElement('section')
  const heading = document.createElement('h2')
  heading.appendChild(document.createTextNode('Портрет'))
  section.appendChild(heading)
  if (!selected.length) appendProse(section, portrait.neutral)
  for (const { text, reject } of selected) {
    const group = document.createElement('div')
    appendProse(group, text)
    const button = document.createElement('button')
    button.className = 'gbe-button'
    button.type = 'button'
    button.appendChild(document.createTextNode('Это неправда'))
    const reaction = document.createElement('div')
    reaction.setAttribute('role', 'status')
    reaction.setAttribute('aria-live', 'polite')
    button.addEventListener('click', event => {
      event.stopPropagation()
      appendProse(reaction, reject)
      button.disabled = true
    }, { once: true })
    group.append(button, reaction)
    section.appendChild(group)
  }
  host.appendChild(section)
}
