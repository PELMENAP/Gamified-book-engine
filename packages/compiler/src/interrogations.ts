import { createResolvedChapter, resolve } from '@gbe/core'
import { isInterrogations, MAX_INTERROGATIONS, MAX_LAWS } from '@gbe/format'
import type { CompiledChapter, DeckSource, Interrogation, InterrogationAnswer, LawSource } from '@gbe/format'
import type { ContainerNode, ParagraphNode } from './ast.ts'
import { toResolvedGlossaryTable, type GlossaryTable } from './glossary.ts'
import { buildSnapshot, renderChapterText } from './text-output.ts'

function answer(line: string): InterrogationAnswer {
  const match = /^(A|W)\s+(\S+)\s+(.+?)\s*=>\s*(.+)$/.exec(line)
  if (!match) throw new Error('Invalid interrogation answer')
  const facts: Record<string, string> = Object.create(null)
  const result: InterrogationAnswer = { id: match[2]!, text: match[3]!.trim(), witness: match[1] === 'W', facts }
  for (const effect of match[4]!.split(',')) {
    const parsed = /^(law|fact)\.([\w-]+)\s*=\s*([\w-]+)$/.exec(effect.trim())
    if (!parsed) throw new Error('Invalid interrogation effect')
    const id = parsed[2]!
    const value = parsed[3]!
    if (parsed[1] === 'law') {
      if (result.law) throw new Error('Multiple laws in one answer')
      result.law = { id, value }
    } else {
      if (Object.hasOwn(facts, id)) throw new Error('Duplicate fact in one answer')
      facts[id] = value
    }
  }
  return result
}

export function parseInterrogation(node: ContainerNode) {
  const params = new Map<string, string>()
  for (const field of (node.params?.text ?? '').trim().split(/\s+/)) {
    const match = /^(id|with)=([\w-]+)$/.exec(field)
    if (!match || params.has(match[1]!)) throw new Error('Invalid interrogation parameters')
    params.set(match[1]!, match[2]!)
  }
  const id = params.get('id')
  const speaker = params.get('with')
  if (!id || !speaker) throw new Error('Missing interrogation id or speaker')
  const lines: string[] = []
  let first: ParagraphNode | undefined
  for (const child of node.children) {
    if (child.kind === 'print') {
      if (child.children.some(item => item.kind !== 'paragraph')) throw new Error('Invalid print passage')
      continue
    }
    if (child.kind !== 'paragraph' || child.speaker) throw new Error('Invalid interrogation body')
    first ??= child
    const text = child.children.map(part => {
      if (part.kind !== 'text') throw new Error('Interrogation lines require plain text')
      return part.text
    }).join('')
    for (const line of text.split('\n')) lines.push(line.trim())
  }
  const question = /^Q\s+(.+)$/.exec(lines.shift() ?? '')?.[1]
  if (!question || !first) throw new Error('Missing interrogation question')
  const answers: InterrogationAnswer[] = []
  for (const line of lines) {
    const reaction = /^R\s+(\S+)\s+(.+)$/.exec(line)
    if (reaction) {
      const option = answers.find(item => item.id === reaction[1])
      if (!option || option.reaction) throw new Error('Reaction requires a unique preceding answer')
      option.reaction = reaction[2]!
    } else {
      answers.push(answer(line))
    }
  }
  return { id, with: speaker, first, question, answers }
}

export function extractInterrogation(node: ContainerNode): Interrogation {
  const { first, ...entry } = parseInterrogation(node)
  if (!first.id) throw new Error('Missing permanent block id for an interrogation')
  node.params = null
  node.children = [{ ...first, children: [] }]
  return { ...entry, blockId: first.id.value }
}

interface ChapterInput {
  chapter: CompiledChapter
  interrogations: Interrogation[]
}

export function lintInterrogations(
  chapters: readonly ChapterInput[], deck: DeckSource, laws: readonly LawSource[],
  defaultLocale: string, glossary: GlossaryTable,
): void {
  if (laws.length > MAX_LAWS) throw new Error('Too many ontology flags')
  const byId = new Map(laws.map(law => [law.id, law.values]))
  const ids = new Set<string>()
  const established = new Set<string>()
  const facts = new Set<string>()
  for (const [index, item] of chapters.entries()) {
    const { chapter, interrogations } = item
    if (!interrogations.length) continue
    if (!isInterrogations(interrogations, byId, chapter.blocks.map(block => block.id))) {
      throw new Error(`Invalid interrogation metadata in ${chapter.chapterId}`)
    }
    for (const entry of interrogations) {
      if (ids.has(entry.id) || ids.size >= MAX_INTERROGATIONS) throw new Error('Duplicate or excess interrogation')
      ids.add(entry.id)
      const assigned = new Set(entry.answers.flatMap(option => Object.keys(option.facts)))
      for (const key of assigned) {
        if (facts.has(key)) throw new Error('Interrogation fact already assigned')
        facts.add(key)
      }
      const law = entry.answers[0]?.law?.id
      if (!law) continue
      if (established.has(law)) throw new Error('An interrogation cannot change an established law')
      established.add(law)
      for (const target of new Set([index + 1, chapters.length - 1])) {
        const next = chapters[target]?.chapter
        if (!next) throw new Error(`Missing chapter after interrogation ${entry.id}`)
        const table = toResolvedGlossaryTable(glossary, next.chapterId)
        const texts = new Set<string>()
        const resolved = createResolvedChapter()
        for (const value of byId.get(law)!) {
          const { snapshot } = buildSnapshot({
            laws: { [law]: value }, defaultLocale, decayLength: next.blocks.length,
          }, deck, laws)
          if (!snapshot) throw new Error('Invalid ontology snapshot')
          resolve(next, snapshot, resolved, table)
          const text = renderChapterText(resolved).replace(/\s+/g, ' ').trim()
          if (!text || texts.has(text)) throw new Error(`Missing visible effect of law.${law} in ${next.chapterId}`)
          texts.add(text)
        }
      }
    }
  }
}
