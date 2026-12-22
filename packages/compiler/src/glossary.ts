import type { ResolvedGlossaryEntry, ResolvedGlossaryForm, ResolvedGlossaryTable } from '@gbe/core'
import type { Block, ChapterId, CompiledChapter, GlossaryEntry } from '@gbe/format'

export interface GlossaryFormEntry {
  key: string
  index: number
  word: string
  gloss: string
  displayByStage: string[]
}

export interface GlossaryWordEntry {
  index: number
  word: string
  meaning: string
  origin: string | null
  forms: GlossaryFormEntry[]
  formByKey: ReadonlyMap<string, GlossaryFormEntry>
  stages: readonly { from: ChapterId; show: string }[]
}

export interface GlossaryTable {
  entries: GlossaryWordEntry[]
  byWord: ReadonlyMap<string, GlossaryWordEntry>
}

export interface GlossaryBuildResult {
  table: GlossaryTable | null
  errors: string[]
}

export interface GlossaryRef {
  wordIndex: number
  formIndex: number
  text: string
  gloss: string
}

export type GlossaryRefResult =
  | { ok: true; ref: GlossaryRef }
  | { ok: false; code: 'unknown-word' | 'missing-form'; message: string }

const BASE_FORM_KEY = 'nom'
const WORD_TOKEN = '{word}'
const GLOSS_TOKEN = '{gloss}'

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

export function formatGlossaryDisplay(show: string, wordText: string, glossText: string): string {
  let out = ''
  let i = 0
  while (i < show.length) {
    if (show.startsWith(WORD_TOKEN, i)) {
      out += wordText
      i += WORD_TOKEN.length
    } else if (show.startsWith(GLOSS_TOKEN, i)) {
      out += glossText
      i += GLOSS_TOKEN.length
    } else {
      out += show.charAt(i)
      i++
    }
  }
  return out
}

export function selectGlossaryStageIndex(entry: { readonly stages: readonly { readonly from: ChapterId; readonly show: string }[] }, chapterId: ChapterId): number {
  if (entry.stages.length === 0) return 0
  let matched = -1
  let matchedFrom = ''
  for (let i = 0; i < entry.stages.length; i++) {
    const stage = entry.stages[i]
    if (stage === undefined) continue
    if (stage.from <= chapterId && (matched < 0 || stage.from >= matchedFrom)) {
      matched = i
      matchedFrom = stage.from
    }
  }
  return matched < 0 ? 0 : matched
}

export function createGlossaryTable(rawEntries: readonly GlossaryEntry[]): GlossaryBuildResult {
  const errors: string[] = []
  const sorted = rawEntries.slice().sort((a, b) => compareStrings(a.word, b.word))
  const seenWords = new Set<string>()
  const entries: GlossaryWordEntry[] = []
  const byWord = new Map<string, GlossaryWordEntry>()

  for (const raw of sorted) {
    if (seenWords.has(raw.word)) {
      errors.push(`duplicate glossary word "${raw.word}"`)
      continue
    }
    seenWords.add(raw.word)

    const formKeys = Object.keys(raw.forms).sort(compareStrings)
    const forms: GlossaryFormEntry[] = []
    const formByKey = new Map<string, GlossaryFormEntry>()

    for (let i = 0; i < formKeys.length; i++) {
      const key = formKeys[i]
      if (key === undefined) continue
      const rawForm = raw.forms[key]
      if (rawForm === undefined) continue
      const displayByStage =
        raw.stages.length === 0
          ? [rawForm.word]
          : raw.stages.map((stage) => formatGlossaryDisplay(stage.show, rawForm.word, rawForm.gloss))
      const formEntry: GlossaryFormEntry = {
        key,
        index: forms.length,
        word: rawForm.word,
        gloss: rawForm.gloss,
        displayByStage,
      }
      forms.push(formEntry)
      formByKey.set(key, formEntry)
    }

    const wordEntry: GlossaryWordEntry = {
      index: entries.length,
      word: raw.word,
      meaning: raw.meaning,
      origin: raw.origin,
      forms,
      formByKey,
      stages: raw.stages,
    }
    entries.push(wordEntry)
    byWord.set(raw.word, wordEntry)
  }

  if (errors.length > 0) return { table: null, errors }
  return { table: { entries, byWord }, errors: [] }
}

export function resolveGlossaryRef(
  table: GlossaryTable,
  wordKey: string,
  formKey: string | null,
): GlossaryRefResult {
  const entry = table.byWord.get(wordKey)
  if (entry === undefined) {
    return { ok: false, code: 'unknown-word', message: `unknown glossary word "${wordKey}"` }
  }
  const targetKey = formKey ?? BASE_FORM_KEY
  const form = entry.formByKey.get(targetKey)
  if (form === undefined) {
    const message =
      formKey === null
        ? `glossary word "${wordKey}" has no "${BASE_FORM_KEY}" form for bare {w ${wordKey}}`
        : `glossary word "${wordKey}" has no form "${formKey}"`
    return { ok: false, code: 'missing-form', message }
  }
  return {
    ok: true,
    ref: {
      wordIndex: entry.index,
      formIndex: form.index,
      text: form.word,
      gloss: form.gloss,
    },
  }
}

export function toResolvedGlossaryTable(table: GlossaryTable, chapterId?: ChapterId): ResolvedGlossaryTable {
  const entries: ResolvedGlossaryEntry[] = table.entries.map((entry) => {
    const activeStage = chapterId === undefined ? null : selectGlossaryStageIndex(entry, chapterId)
    const forms: ResolvedGlossaryForm[] = entry.forms.map((form) => {
      if (activeStage !== null) {
        const display = form.displayByStage[activeStage] ?? form.word
        return { word: form.word, gloss: form.gloss, stages: [display] }
      }
      return { word: form.word, gloss: form.gloss, stages: form.displayByStage }
    })
    return { forms }
  })
  return { entries }
}

export function chapterGlossary(chapter: CompiledChapter, table: GlossaryTable) {
  const used = new Set<number>()
  function collect(blocks: readonly Block[]) {
    for (const block of blocks) {
      for (const run of block.runs) {
        if (run.word !== undefined) used.add(run.word)
      }
    }
  }
  collect(chapter.blocks)
  for (const mod of chapter.mods) if (mod.blocks) collect(mod.blocks)
  if (!used.size) return undefined
  return [...used].sort((a, b) => a - b).map(index => {
    const entry = table.entries[index]
    if (!entry || index > 65535 || entry.forms.length > 256) throw new Error('Unsupported glossary entry')
    const stage = selectGlossaryStageIndex(entry, chapter.chapterId)
    return {
      index,
      meaning: entry.meaning,
      origin: entry.origin,
      forms: entry.forms.map(form => ({
        word: form.word,
        gloss: form.gloss,
        display: form.displayByStage[stage] ?? form.word,
      })),
    }
  })
}
