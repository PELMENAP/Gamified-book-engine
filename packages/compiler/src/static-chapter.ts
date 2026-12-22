import type { CompiledChapter, ResolvedChapter } from '@gbe/format'
import type { BlockNode, ContainerNode, Position, SceneNode } from './ast.ts'
import { compileParsedChapter, type CompileChapterInput, type CompileChapterResult, type CompileError } from './merge.ts'
import { parseChapter } from './parser.ts'

interface PrintRange {
  pos: Position
  first: number
  end: number
}

const printRanges = new WeakMap<CompiledChapter, PrintRange[]>()

function interactive(node: ContainerNode): boolean {
  return node.kind === 'interrogation' || node.kind === 'lock' || node.kind === 'portrait'
}

export function compileStaticChapter(input: CompileChapterInput): CompileChapterResult {
  return compileStaticSource(input, false)
}

export function compilePrintTranslations(input: CompileChapterInput): CompileChapterResult {
  const { cards, laws } = input.symbols
  return compileStaticSource({ ...input, layers: [], symbols: { cards, laws, strings: [] } }, true)
}

function compileStaticSource(input: CompileChapterInput, printOnly: boolean): CompileChapterResult {
  const parsed = parseChapter(input.scenes)
  const errors: CompileError[] = parsed.errors.map(error => ({
    code: 'parse-error', pos: error.pos, message: `invalid chapter syntax (${error.code})`,
  }))
  if (errors.length) return { chapter: null, errors }
  const ranges: PrintRange[] = []
  let count = 0

  function fail(node: ContainerNode, message: string): void {
    errors.push({ code: 'parse-error', pos: node.pos, message })
  }

  function inspectBody(node: BlockNode): void {
    if (node.kind === 'paragraph') return
    if (interactive(node) || node.kind === 'print') {
      fail(node, 'nested interactive content or misplaced ::print')
      return
    }
    for (const child of node.children) inspectBody(child)
  }

  function replace(nodes: readonly BlockNode[], insidePrint?: boolean): BlockNode[]
  function replace(nodes: readonly (BlockNode | SceneNode)[], insidePrint?: boolean): (BlockNode | SceneNode)[]
  function replace(nodes: readonly (BlockNode | SceneNode)[], insidePrint = false): (BlockNode | SceneNode)[] {
    const result: (BlockNode | SceneNode)[] = []
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i]
      if (!node) continue
      if (node.kind === 'paragraph') {
        if (printOnly && !insidePrint) continue
        result.push(node)
        count++
      } else if (node.kind === 'print') {
        fail(node, 'orphan ::print requires an interactive block')
      } else if (node.kind === 'scene' || !interactive(node)) {
        node.children = replace(node.children, insidePrint)
        result.push(node)
      } else {
        const previousErrors = errors.length
        const candidates: ContainerNode[] = []
        for (const child of node.children) {
          if (child.kind === 'print') candidates.push(child)
          else inspectBody(child)
        }
        const next = nodes[i + 1]
        if (next?.kind === 'print') {
          candidates.push(next)
          i++
        }
        const replacement = candidates[0]
        if (printOnly && !replacement) continue
        if (!replacement || candidates.length !== 1) {
          fail(node, `::${node.kind} requires exactly one ::print replacement`)
          continue
        }
        for (const child of replacement.children) inspectBody(child)
        if (errors.length !== previousErrors) continue
        const first = count
        for (const child of replace(replacement.children, true)) result.push(child)
        if (count === first) fail(replacement, 'empty ::print replacement')
        else ranges.push({ pos: replacement.pos, first, end: count })
      }
    }
    return result
  }

  for (const file of parsed.files) file.children = replace(file.children)
  if (errors.length) return { chapter: null, errors }
  const result = compileParsedChapter({ ...input, rejectLocks: true }, parsed)
  if (!printOnly && result.chapter && ranges.length) printRanges.set(result.chapter, ranges)
  return result
}

export function missingPrintReplacement(chapter: CompiledChapter, out: ResolvedChapter): CompileError | null {
  const ranges = printRanges.get(chapter)
  if (!ranges) return null
  const visible = new Uint8Array(chapter.blocks.length)
  const replacements = new Map<string, string>()
  for (const mod of chapter.mods) {
    if (mod.op !== 'replace') continue
    for (const block of mod.blocks ?? []) replacements.set(block.id, mod.target)
  }
  for (let i = 0; i < out.blockCount; i++) {
    const block = out.blocks[i]
    if (!block) continue
    const original = chapter.blocks[block.source]
    if (original && (block.id === original.id || replacements.get(block.id) === original.id)) {
      visible[block.source] = 1
    }
  }
  for (const range of ranges) {
    if (visible.subarray(range.first, range.end).includes(1)) continue
    return { code: 'parse-error', pos: range.pos, message: '::print has no visible text in this edition' }
  }
  return null
}
