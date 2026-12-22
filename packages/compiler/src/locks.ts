import { MAX_LOCK_ANSWERS, normalizeLockAnswer } from '@gbe/crypto'
import type { CompiledChapter, Interrogation } from '@gbe/format'
import { extractInterrogation } from './interrogations.ts'
import { extractPortrait, type PortraitSource } from './portrait.ts'
import type { BlockNode, ContainerNode, SceneNode } from './ast.ts'
import { compileParsedChapter, type CompileChapterInput, type CompileChapterResult } from './merge.ts'
import { parseChapter } from './parser.ts'

export interface CompiledLock {
  lockId: string
  hint: string
  blockId: string
  answers: string[]
  payload: CompiledChapter
}

function lockParameters(node: ContainerNode) {
  const text = node.params?.text.trim() ?? ''
  const fields = new Map<string, string>()
  const pattern = /(?:(id|hint)=([a-zA-Z0-9._-]{1,256})|answers="([^"]+)")(?:[ \t]+|$)/y
  while (pattern.lastIndex < text.length) {
    const match = pattern.exec(text)
    if (!match) throw new Error('Invalid lock parameters')
    const name = match[1] ?? 'answers'
    if (fields.has(name)) throw new Error('Duplicate lock parameter')
    fields.set(name, match[2] ?? match[3]!)
  }
  const lockId = fields.get('id')
  const hint = fields.get('hint')
  const answers = fields.get('answers')?.split('|', MAX_LOCK_ANSWERS + 1)
  if (!lockId || !hint || !answers || answers.length > MAX_LOCK_ANSWERS ||
    answers.some((answer) => normalizeLockAnswer(answer) === null)) throw new Error('Invalid lock parameters')
  return { lockId, hint, answers }
}

export function compileEncryptedChapter(
  input: CompileChapterInput, locks: CompiledLock[], interrogations: Interrogation[] = [],
  portraits: PortraitSource[] = [],
): CompileChapterResult {
  const parsed = parseChapter(input.scenes)
  if (parsed.errors.length) throw new Error('Invalid chapter source')
  const { cards, laws } = input.symbols
  const protectedIds = new Set<string>()

  function visit(nodes: BlockNode[], scene: SceneNode | null, root = false): void {
    for (const node of nodes) {
      if (node.kind === 'paragraph') continue
      if (node.kind === 'portrait') {
        if (!root && (!scene || nodes !== scene.children)) throw new Error('Invalid portrait placement')
        portraits.push(extractPortrait(node))
        continue
      }
      if (node.kind === 'interrogation') {
        if (!scene || nodes !== scene.children) throw new Error('Invalid interrogation placement')
        const entry = extractInterrogation(node)
        interrogations.push(entry)
        protectedIds.add(entry.blockId)
        continue
      }
      if (node.kind !== 'lock') {
        visit(node.children, node.kind === 'optional' ? scene : null)
        continue
      }
      if (!scene) throw new Error('Invalid lock placement')
      const params = lockParameters(node)
      const paragraphs = []
      for (const child of node.children) {
        if (child.kind === 'print') {
          visit(child.children, null)
          continue
        }
        if (child.kind !== 'paragraph' || !child.id) throw new Error('Invalid lock body')
        protectedIds.add(child.id.value)
        paragraphs.push(child)
      }
      const first = paragraphs[0]
      if (!first?.id) throw new Error('Empty lock')
      const payload = compileParsedChapter(
        { ...input, scenes: [], layers: [], symbols: { cards, laws, strings: [] }, rejectLocks: true },
        { files: [{ kind: 'file', pos: scene.pos, children: [{ ...scene, children: paragraphs }] }], errors: [] },
      )
      if (!payload.chapter) throw new Error('Invalid lock content')
      locks.push({ ...params, blockId: first.id.value, payload: payload.chapter })
      node.params = null
      node.children = [{ ...first, speaker: null, children: [] }]
    }
  }

  for (const file of parsed.files) {
    for (const node of file.children) {
      if (node.kind === 'scene') visit(node.children, node)
      else visit([node], null, true)
    }
  }
  const merged = compileParsedChapter({ ...input, rejectLocks: false }, parsed)
  if (merged.chapter?.mods.some((mod) => protectedIds.has(mod.target) ||
    mod.blocks?.some((block) => protectedIds.has(block.id)))) throw new Error('Layer references protected block')
  return merged
}
