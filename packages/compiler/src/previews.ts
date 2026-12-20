import { readFileSync, statSync } from 'node:fs'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import type { DeckSource } from '@gbe/format'
import type { InlineNode, Position } from './ast.ts'
import { formatPosition } from './errors.ts'
import { checkPunctuation } from './lint-text.ts'
import type { CardCostEntry, LintDiagnostic } from './lint-types.ts'
import { parseBmd } from './parser.ts'

export type PreviewErrorCode =
  | 'invalid-path'
  | 'missing-preview'
  | 'parse-error'
  | 'punctuation-error'
  | 'literal-brace'

export interface PreviewError {
  cardId: string
  code: PreviewErrorCode
  message: string
  pos: Position
}

export interface PreviewValidationResult {
  previews: Map<string, string>
  errors: PreviewError[]
}

export function formatPreviewError(error: PreviewError): string {
  return `${formatPosition(error.pos)}: [${error.code}] ${error.cardId}: ${error.message}`
}

function isSafeRelativePreviewPath(bookRoot: string, previewPath: string): { fullPath: string; relPath: string } | null {
  if (previewPath.length === 0 || isAbsolute(previewPath)) return null
  if (/^[a-zA-Z]:/.test(previewPath)) return null
  const normalizedRoot = resolve(bookRoot)
  const rootPrefix = normalizedRoot.endsWith(sep) ? normalizedRoot : `${normalizedRoot}${sep}`
  const fullPath = resolve(normalizedRoot, previewPath)
  if (fullPath === normalizedRoot || !fullPath.startsWith(rootPrefix)) return null
  const relPath = relative(normalizedRoot, fullPath).split(sep).join('/')
  if (relPath.startsWith('..') || relPath.length === 0) return null
  return { fullPath, relPath }
}

function extractInlineText(nodes: readonly InlineNode[]): string {
  let out = ''
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i]
    if (node === undefined) continue
    switch (node.kind) {
      case 'text':
        out += node.text
        break
      case 'show':
      case 'hide':
      case 'if':
      case 'tempo':
        out += extractInlineText(node.children)
        break
      case 'alt':
        if (node.variants[0] !== undefined) out += extractInlineText(node.variants[0])
        break
      case 'decay':
        if (node.stages[0] !== undefined) out += extractInlineText(node.stages[0])
        break
      case 'word':
        out += node.word.text
        break
    }
  }
  return out
}

export function validateCardPreviews(bookRoot: string, deck: DeckSource): PreviewValidationResult {
  const previews = new Map<string, string>()
  const errors: PreviewError[] = []

  for (let i = 0; i < deck.cards.length; i++) {
    const card = deck.cards[i]
    if (card === undefined) continue
    const safe = isSafeRelativePreviewPath(bookRoot, card.preview)
    if (safe === null) {
      errors.push({
        cardId: card.id,
        code: 'invalid-path',
        message: `preview path must stay inside book root: ${card.preview}`,
        pos: { file: card.preview, line: 1, col: 1 },
      })
      continue
    }

    let source: string
    try {
      const stats = statSync(safe.fullPath)
      if (!stats.isFile()) {
        errors.push({
          cardId: card.id,
          code: 'missing-preview',
          message: `preview path is not a file: ${safe.relPath}`,
          pos: { file: safe.relPath, line: 1, col: 1 },
        })
        continue
      }
      source = readFileSync(safe.fullPath, 'utf8')
    } catch {
      errors.push({
        cardId: card.id,
        code: 'missing-preview',
        message: `preview file not found: ${safe.relPath}`,
        pos: { file: safe.relPath, line: 1, col: 1 },
      })
      continue
    }

    const lines = source.split(/\r?\n/)
    for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
      const lineText = lines[lineIdx] ?? ''
      const braceIdx = lineText.search(/[{}]/)
      if (braceIdx >= 0) {
        errors.push({
          cardId: card.id,
          code: 'literal-brace',
          message: `literal brace "${lineText.charAt(braceIdx)}" is not allowed in preview text`,
          pos: { file: safe.relPath, line: lineIdx + 1, col: braceIdx + 1 },
        })
      }
    }

    const parsed = parseBmd(source, safe.relPath)
    for (const err of parsed.errors) {
      errors.push({
        cardId: card.id,
        code: 'parse-error',
        message: err.message,
        pos: err.pos,
      })
    }

    const seen = new Set<string>()
    const punctDiagnostics: LintDiagnostic[] = []
    for (const node of parsed.ast.children) {
      if (node.kind !== 'paragraph') continue
      const text = extractInlineText(node.children)
      checkPunctuation(text, node.pos, card.id, 'preview', seen, punctDiagnostics)
    }
    for (const diag of punctDiagnostics) {
      errors.push({
        cardId: card.id,
        code: 'punctuation-error',
        message: diag.message,
        pos: diag.pos,
      })
    }

    previews.set(card.id, source.trim())
  }

  return { previews, errors }
}

export function formatCardCostReport(
  cardCosts: readonly CardCostEntry[],
  cardCoverage?: Readonly<Record<string, readonly string[]>>,
): string {
  if (cardCosts.length === 0) return 'No text-affecting cards reported.\n'
  const lines: string[] = []
  for (let i = 0; i < cardCosts.length; i++) {
    const entry = cardCosts[i]
    if (entry === undefined) continue
    const netLabel = entry.netWords > 0 ? `+${entry.netWords}` : `${entry.netWords}`
    const status = entry.covered ? 'covered' : 'no material in this chapter'
    const chapters = cardCoverage?.[entry.cardId]
    const covLabel = chapters !== undefined ? ` | chapters: ${chapters.length > 0 ? chapters.join(', ') : 'none'}` : ''
    lines.push(
      `${entry.cardId}: +${entry.addedWords} / -${entry.removedWords} (net ${netLabel}) [${status}]${covLabel}`,
    )
  }
  return `${lines.join('\n')}\n`
}
