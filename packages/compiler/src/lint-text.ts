import type { CompiledChapter, ResolvedChapter } from '@gbe/format'
import type { Position } from './ast.ts'
import { addUniqueDiagnostic, defaultPosition } from './lint-types.ts'
import type { ChapterSourceMap, LintDiagnostic } from './lint-types.ts'

const SPACE_BEFORE_PUNCT = new Set([',', '.', '!', '?', ':', ';', ')', '»'])
const DOUBLE_PUNCT_SELF = new Set([',', ';', ':', '!', '?'])
const MIXED_DOUBLE_LEFT = new Set([',', ';', ':', '.', '!', '?'])
const LETTER_PATTERN = /\p{L}/u
const LETTER_OR_DIGIT_PATTERN = /[\p{L}\p{N}]/u

export function countWordsInText(text: string): number {
  const trimmed = text.trim()
  if (trimmed.length === 0) return 0
  return trimmed.split(/\s+/).length
}

export function textOfResolvedBlock(resolved: ResolvedChapter, blockIndex: number): string {
  const block = resolved.blocks[blockIndex]
  if (block === undefined) return ''
  let out = ''
  for (let i = 0; i < block.runCount; i++) {
    const run = resolved.runs[block.runStart + i]
    if (run !== undefined) out += run.text
  }
  return out
}

export function checkPunctuation(
  text: string,
  pos: Position,
  blockId: string,
  variant: string,
  seen: Set<string>,
  out: LintDiagnostic[],
): void {
  for (let i = 0; i < text.length; i++) {
    const ch = text.charAt(i)
    const next = i + 1 < text.length ? text.charAt(i + 1) : ''

    if ((ch === ' ' || ch === '\t') && SPACE_BEFORE_PUNCT.has(next)) {
      addUniqueDiagnostic(seen, out, {
        severity: 'error',
        code: 'space-before-punct',
        message: `space before punctuation "${next}" in block ^${blockId} (${variant})`,
        pos,
        blockId,
        variant,
      })
    }

    if (ch === '.' && next === '.') {
      const prev = i > 0 ? text.charAt(i - 1) : ''
      const after = i + 2 < text.length ? text.charAt(i + 2) : ''
      const isEllipsis = prev === '.' || after === '.'
      if (!isEllipsis) {
        addUniqueDiagnostic(seen, out, {
          severity: 'error',
          code: 'double-punct',
          message: `doubled punctuation ".." in block ^${blockId} (${variant})`,
          pos,
          blockId,
          variant,
        })
      }
    } else if (DOUBLE_PUNCT_SELF.has(ch) && next === ch) {
      addUniqueDiagnostic(seen, out, {
        severity: 'error',
        code: 'double-punct',
        message: `doubled punctuation "${ch}${next}" in block ^${blockId} (${variant})`,
        pos,
        blockId,
        variant,
      })
    } else if (MIXED_DOUBLE_LEFT.has(ch) && MIXED_DOUBLE_LEFT.has(next) && ch !== next) {
      const isExpressivePair = (ch === '!' && next === '?') || (ch === '?' && next === '!')
      if (!isExpressivePair && next !== '.') {
        addUniqueDiagnostic(seen, out, {
          severity: 'error',
          code: 'double-punct',
          message: `doubled punctuation "${ch}${next}" in block ^${blockId} (${variant})`,
          pos,
          blockId,
          variant,
        })
      }
    }

    if ((ch === '.' || ch === '!' || ch === '?' || ch === '…') && LETTER_PATTERN.test(next)) {
      addUniqueDiagnostic(seen, out, {
        severity: 'error',
        code: 'missing-space-after-sentence',
        message: `missing space after "${ch}" before "${next}" in block ^${blockId} (${variant})`,
        pos,
        blockId,
        variant,
      })
    }
  }
}

export function checkResolvedVariant(
  chapter: CompiledChapter,
  sourceMap: ChapterSourceMap | undefined,
  resolved: ResolvedChapter,
  variant: string,
  seen: Set<string>,
  out: LintDiagnostic[],
): void {
  const fallback = defaultPosition(chapter.chapterId)

  for (let i = 0; i < chapter.blocks.length; i++) {
    const block = chapter.blocks[i]
    if (block === undefined || !block.core) continue
    let found = false
    for (let j = 0; j < resolved.blockCount; j++) {
      const candidate = resolved.blocks[j]
      if (candidate !== undefined && candidate.core && (candidate.source === i || candidate.id === block.id)) {
        found = true
        break
      }
    }
    if (!found) {
      addUniqueDiagnostic(seen, out, {
        severity: 'error',
        code: 'missing-core',
        message: `core block ^${block.id} is missing in variant ${variant}`,
        pos: sourceMap?.blockPos.get(block.id) ?? fallback,
        blockId: block.id,
        variant,
      })
    }
  }

  for (let i = 0; i < chapter.scenes.length; i++) {
    const scene = chapter.scenes[i]
    if (scene === undefined || scene.blockCount === 0) continue
    const end = scene.firstBlock + scene.blockCount
    let hasBlock = false
    for (let j = 0; j < resolved.blockCount; j++) {
      const candidate = resolved.blocks[j]
      if (candidate !== undefined && candidate.source >= scene.firstBlock && candidate.source < end) {
        hasBlock = true
        break
      }
    }
    if (!hasBlock) {
      let firstText = scene.firstBlock
      while (firstText < end) {
        const block = chapter.blocks[firstText]
        if ((block?.kind !== 'lock' && block?.kind !== 'interrogation') || block.runs.length !== 0) break
        firstText++
      }
      if (firstText === end) continue
      addUniqueDiagnostic(seen, out, {
        severity: 'error',
        code: 'empty-scene',
        message: `scene ${scene.id} has no visible blocks in variant ${variant}`,
        pos: sourceMap?.scenePos.get(scene.id) ?? fallback,
        sceneId: scene.id,
        variant,
      })
    }
  }

  for (let i = 0; i < resolved.blockCount; i++) {
    const block = resolved.blocks[i]
    if (block === undefined) continue
    const text = textOfResolvedBlock(resolved, i)
    const pos = sourceMap?.blockPos.get(block.id) ?? fallback
    if (block.kind === 'line') {
      const trimmed = text.trim()
      if (trimmed.length === 0) {
        addUniqueDiagnostic(seen, out, {
          severity: 'error',
          code: 'broken-dialogue',
          message: `dialogue line ^${block.id} is empty in variant ${variant}`,
          pos,
          blockId: block.id,
          variant,
        })
      } else if ((trimmed.startsWith('—') || trimmed.startsWith('–')) && !LETTER_OR_DIGIT_PATTERN.test(trimmed.slice(1))) {
        addUniqueDiagnostic(seen, out, {
          severity: 'error',
          code: 'empty-dialogue-dash',
          message: `dialogue line ^${block.id} has an empty dash in variant ${variant}`,
          pos,
          blockId: block.id,
          variant,
        })
      } else if (!LETTER_OR_DIGIT_PATTERN.test(trimmed)) {
        addUniqueDiagnostic(seen, out, {
          severity: 'error',
          code: 'broken-dialogue',
          message: `dialogue line ^${block.id} has no words in variant ${variant}`,
          pos,
          blockId: block.id,
          variant,
        })
      }
    }
    checkPunctuation(text, pos, block.id, variant, seen, out)
  }
}
