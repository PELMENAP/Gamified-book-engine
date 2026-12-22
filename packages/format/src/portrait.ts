import { CHAPTER_ID_PATTERN, isBlockId } from './ids.ts'

export const PORTRAIT_STATS = ['seen', 'revisits', 'highlights', 'copies', 'notes'] as const
export const PORTRAIT_OPERATORS = ['==', '>=', '<=', '>', '<'] as const

export interface PortraitClaim {
  id: string
  theme: string
  stat: typeof PORTRAIT_STATS[number]
  operator: typeof PORTRAIT_OPERATORS[number]
  threshold: number
  text: string
  reject: string
}

export interface ReaderPortrait {
  neutral: string
  claims: PortraitClaim[]
  themes: { id: string; chapters: { chapter: string; blocks: string[] }[] }[]
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function id(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value)
}

function prose(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 8192 && value.trim().length > 0
}

export function isReaderPortrait(value: unknown, order: readonly string[]): value is ReaderPortrait {
  if (!record(value) || !prose(value['neutral']) || /[{}]/.test(value['neutral'])) return false
  const themes = value['themes']
  const claims = value['claims']
  if (!Array.isArray(themes) || themes.length > 32 || !Array.isArray(claims) || claims.length > 256) return false
  const known = new Set<string>()
  const allowed = new Set(order)
  for (const theme of themes) {
    if (!record(theme) || !id(theme['id']) || known.has(theme['id'])) return false
    known.add(theme['id'])
    const groups = theme['chapters']
    if (!Array.isArray(groups) || groups.length > allowed.size) return false
    const chapters = new Set<string>()
    const blocks = new Set<string>()
    for (const group of groups) {
      if (!record(group)) return false
      const chapter = group['chapter']
      const ids = group['blocks']
      if (typeof chapter !== 'string' || !CHAPTER_ID_PATTERN.test(chapter) || !allowed.has(chapter) ||
        chapters.has(chapter) || !Array.isArray(ids) || !ids.length || ids.length > 65536) return false
      chapters.add(chapter)
      for (const block of ids) {
        if (typeof block !== 'string' || !isBlockId(block) || blocks.has(block)) return false
        blocks.add(block)
      }
    }
  }
  const seen = new Set<string>()
  for (const claim of claims) {
    if (!record(claim) || !id(claim['id']) || seen.has(claim['id']) ||
      !id(claim['theme']) || !known.has(claim['theme']) || !PORTRAIT_STATS.some(stat => stat === claim['stat']) ||
      !PORTRAIT_OPERATORS.some(op => op === claim['operator']) ||
      typeof claim['threshold'] !== 'number' || !Number.isSafeInteger(claim['threshold']) || claim['threshold'] < 0 ||
      !prose(claim['text']) || !prose(claim['reject'])) return false
    const token = `{stat.${claim['theme']}.${claim['stat']}}`
    if (/[{}]/.test(claim['text'].replaceAll(token, '')) || /[{}]/.test(claim['reject'].replaceAll(token, ''))) return false
    seen.add(claim['id'])
  }
  return true
}
