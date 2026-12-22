import { isReaderPortrait, PORTRAIT_OPERATORS, PORTRAIT_STATS } from '@gbe/format'
import type { Block, CompiledChapter, PortraitClaim, ReaderPortrait, ThemeSource } from '@gbe/format'
import type { ContainerNode } from './ast.ts'
import { DEFAULT_REPROACH_PATTERNS } from './lint-dataflow.ts'
import { parseChapter, type SourceFile } from './parser.ts'

export type PortraitSource =
  | { id: string; neutral: string }
  | { id: string; claim: PortraitClaim; reproach: boolean }

export function extractPortraitFiles(files: readonly SourceFile[]): PortraitSource[] {
  const parsed = parseChapter(files)
  if (parsed.errors.length) throw new Error('Invalid portrait source')
  const sources: PortraitSource[] = []
  for (const file of parsed.files) {
    for (const node of file.children) {
      if (node.kind !== 'portrait') throw new Error('Portrait files accept only portrait directives')
      sources.push(extractPortrait(node))
    }
  }
  return sources
}

export function extractPortrait(node: ContainerNode): PortraitSource {
  const raw = node.params?.text.trim() ?? ''
  const fields = new Map<string, string>()
  const pattern = /(?:(id|neutral|reproach)=([\w-]+)|(requires|reject)="([^"]+)")(?:[ \t]+|$)/y
  while (pattern.lastIndex < raw.length) {
    const match = pattern.exec(raw)
    if (!match) throw new Error('Invalid portrait parameters')
    const key = match[1] ?? match[3]!
    if (fields.has(key)) throw new Error('Duplicate portrait parameter')
    fields.set(key, match[2] ?? match[4]!)
  }
  const id = fields.get('id')
  if (!id) throw new Error('Missing portrait id')
  const paragraphs: string[] = []
  for (const paragraph of node.children) {
    if (paragraph.kind === 'print' && paragraph.children.every(child => child.kind === 'paragraph')) continue
    if (paragraph.kind !== 'paragraph' || paragraph.speaker) throw new Error('Invalid portrait body')
    const line = paragraph.children.map(part => {
      if (part.kind !== 'text') throw new Error('Unsupported portrait markup')
      return part.text
    }).join('')
    paragraphs.push(line)
  }
  const text = paragraphs.join('\n\n')
  node.children = []
  node.params = null
  if (fields.has('neutral')) {
    if (fields.size !== 2 || fields.get('neutral') !== 'true') throw new Error('Invalid neutral portrait')
    return { id, neutral: text }
  }
  const requires = /^stat\.([\w-]+)\.([a-z]+)\s*(>=|<=|==|>|<)\s*(\d+)$/.exec(fields.get('requires') ?? '')
  const stat = PORTRAIT_STATS.find(value => value === requires?.[2])
  const operator = PORTRAIT_OPERATORS.find(value => value === requires?.[3])
  const reject = fields.get('reject')
  const reproach = fields.get('reproach') ?? 'false'
  if (!requires || !stat || !operator || !reject || !['true', 'false'].includes(reproach)) {
    throw new Error('Invalid portrait condition or missing rejection response')
  }
  const claim = { id, theme: requires[1]!, stat, operator, threshold: Number(requires[4]), text, reject }
  return { id, claim, reproach: reproach === 'true' }
}

export function compilePortrait(
  sources: PortraitSource[],
  chapters: readonly { chapter: CompiledChapter }[],
  themes: readonly ThemeSource[],
): ReaderPortrait | undefined {
  if (!sources.length) return undefined
  const ids = new Set<string>()
  const used = new Set<string>()
  const claims: PortraitClaim[] = []
  let neutral: string | undefined
  for (const entry of sources) {
    if (ids.has(entry.id)) throw new Error('Duplicate portrait id')
    ids.add(entry.id)
    if ('neutral' in entry) {
      if (neutral !== undefined) throw new Error('Duplicate neutral portrait')
      neutral = entry.neutral
      continue
    }
    const { claim } = entry
    const bit = themes.findIndex(theme => theme.id === claim.theme)
    if (bit < 0 || bit >= 32) throw new Error('Unknown portrait theme')
    if (themes[bit]?.sensitive && (entry.reproach ||
      DEFAULT_REPROACH_PATTERNS.some(pattern => pattern.test(claim.text) || pattern.test(claim.reject)))) {
      throw new Error(`sensitive-reproach in portrait ${claim.id}`)
    }
    used.add(claim.theme)
    claims.push(claim)
  }
  if (!neutral) throw new Error('Missing neutral portrait')
  const groups = themes.flatMap((theme, bit) => {
    if (!used.has(theme.id)) return []
    const groups: { chapter: string; blocks: string[] }[] = []
    for (const { chapter } of chapters) {
      const blocks: string[] = []
      const collect = (block: Block) => {
        if ((block.themes & (1 << bit)) !== 0 && block.runs.length) blocks.push(block.id)
      }
      chapter.blocks.forEach(collect)
      for (const mod of chapter.mods) mod.blocks?.forEach(collect)
      if (blocks.length) groups.push({ chapter: chapter.chapterId, blocks })
    }
    return [{ id: theme.id, chapters: groups }]
  })
  const portrait = { neutral, claims, themes: groups }
  if (!isReaderPortrait(portrait, chapters.map(item => item.chapter.chapterId))) {
    throw new Error('Invalid portrait or out-of-scope statistic')
  }
  return portrait
}
