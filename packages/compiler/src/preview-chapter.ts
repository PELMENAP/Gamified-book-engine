import type { BlockNode, ContainerNode } from './ast.ts'
import { parseInterrogation } from './interrogations.ts'
import { compileParsedChapter, type CompileChapterInput, type CompileChapterResult, type CompileError } from './merge.ts'
import { parseChapter } from './parser.ts'

function showQuestion(node: ContainerNode): void {
  const { first, question, answers } = parseInterrogation(node)
  const lines = [question]
  for (const answer of answers) if (!answer.witness) lines.push('— ' + answer.text)
  node.params = null
  node.children = [{ ...first, children: [{ kind: 'text', pos: first.pos, text: lines.join('\n') }] }]
}

export function compilePreviewChapter(input: CompileChapterInput): CompileChapterResult {
  const parsed = parseChapter(input.scenes)
  const errors: CompileError[] = []

  function visit(nodes: readonly BlockNode[]): void {
    for (const node of nodes) {
      if (node.kind === 'paragraph') continue
      if (node.kind !== 'interrogation') {
        visit(node.children)
        continue
      }
      try {
        showQuestion(node)
      } catch (error) {
        errors.push({
          code: 'parse-error', pos: node.pos, message: error instanceof Error ? error.message : 'Invalid interrogation',
        })
      }
    }
  }

  if (!parsed.errors.length) {
    for (const file of parsed.files) {
      for (const node of file.children) visit(node.kind === 'scene' ? node.children : [node])
    }
  }
  return errors.length ? { chapter: null, errors } : compileParsedChapter(input, parsed)
}
