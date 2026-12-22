import {
  CHAPTER_ID_PATTERN,
  EXPR_MAX_LENGTH,
  EXPR_MAX_STACK,
  IR_FORMAT,
  OP_AND,
  OP_COUNT,
  OP_OPERANDS,
  OP_POPS,
  OP_TRUE,
  SCENE_ID_PATTERN,
} from '@gbe/format'
import type {
  Block,
  BlockId,
  BlockKind,
  ChapterId,
  CompiledChapter,
  Cue,
  DecayRule,
  ExprRef,
  Layer,
  Mod,
  Pace,
  Run,
  Scene,
} from '@gbe/format'
import type { BlockNode, InlineNode, ParagraphNode, Position, RawText } from './ast.ts'
import { formatPosition } from './errors.ts'
import type { ChapterSourceMap } from './lint-types.ts'
import { compileExpr } from './expr-compile.ts'
import type { ExprSymbols } from './expr-compile.ts'
import { resolveGlossaryRef } from './glossary.ts'
import type { GlossaryTable } from './glossary.ts'
import { parseLayerBmd } from './layer-parser.ts'
import type { LayerBlockNode } from './layer-parser.ts'
import { parseChapter } from './parser.ts'
import type { ChapterParseResult, SourceFile } from './parser.ts'

export type CompileErrorCode =
  | 'parse-error'
  | 'layer-error'
  | 'expr-error'
  | 'glossary-error'
  | 'scene-params'
  | 'missing-target'
  | 'core-remove'
  | 'core-replace'
  | 'time-modifies-core'
  | 'mod-conflict'
  | 'unprotected-lock'

export interface CompileError {
  code: CompileErrorCode
  message: string
  pos: Position
}

export interface CompileChapterInput {
  chapterId: ChapterId
  contentVersion: number
  scenes: readonly SourceFile[]
  layers?: readonly SourceFile[]
  symbols: ExprSymbols
  speakers?: ReadonlyMap<string, number>
  themes?: ReadonlyMap<string, number>
  glossary?: GlossaryTable
  rejectLocks?: boolean
}

export interface CompileChapterResult {
  chapter: CompiledChapter | null
  sourceMap?: ChapterSourceMap
  errors: CompileError[]
}

interface RunContext {
  when: ExprRef | undefined
  decayStage: number | undefined
  tempo: 'word' | undefined
}

const VALID_PACE = new Set<string>(['flow', 'para', 'word'])
const CONTAINER_BLOCK_KIND = new Map<string, BlockKind>([
  ['recap', 'recap'],
  ['portrait', 'portrait'],
  ['interrogation', 'interrogation'],
  ['lock', 'lock'],
])

export function formatCompileError(error: CompileError): string {
  return `${formatPosition(error.pos)}: [${error.code}] ${error.message}`
}

function compareErrors(a: CompileError, b: CompileError): number {
  if (a.pos.file !== b.pos.file) return a.pos.file < b.pos.file ? -1 : 1
  return a.pos.line - b.pos.line || a.pos.col - b.pos.col
}

function simulatedPeakStack(program: Int16Array): number {
  let ip = 0
  let sp = 0
  let peak = 0
  while (ip < program.length) {
    const op = program[ip]
    ip++
    if (op === undefined || op <= 0 || op >= OP_COUNT) return EXPR_MAX_STACK + 1
    const operands = OP_OPERANDS[op] ?? 0
    const pops = OP_POPS[op] ?? 0
    sp = sp - pops + 1
    if (sp > peak) peak = sp
    ip += operands
  }
  return peak
}

function parseKeyValues(raw: RawText, errors: CompileError[]): Map<string, { value: string; pos: Position }> {
  const result = new Map<string, { value: string; pos: Position }>()
  const text = raw.text
  let i = 0
  const posAt = (offset: number): Position => ({ file: raw.pos.file, line: raw.pos.line, col: raw.pos.col + offset })

  while (i < text.length) {
    while (i < text.length && (text.charAt(i) === ' ' || text.charAt(i) === '\t')) i++
    if (i >= text.length) break
    const keyStart = i
    while (i < text.length && /[A-Za-z0-9_-]/.test(text.charAt(i))) i++
    const key = text.slice(keyStart, i)
    if (key.length === 0 || text.charAt(i) !== '=') {
      errors.push({ code: 'scene-params', message: `invalid scene parameter near "${text.slice(keyStart)}"`, pos: posAt(keyStart) })
      break
    }
    i++
    let value = ''
    let valuePos = posAt(i)
    if (text.charAt(i) === '"') {
      i++
      valuePos = posAt(i)
      const start = i
      while (i < text.length && text.charAt(i) !== '"') i++
      if (i >= text.length) {
        errors.push({ code: 'scene-params', message: `unterminated quoted value for "${key}"`, pos: valuePos })
        break
      }
      value = text.slice(start, i)
      i++
    } else {
      const start = i
      while (i < text.length && text.charAt(i) !== ' ' && text.charAt(i) !== '\t') i++
      value = text.slice(start, i)
    }
    if (key === 'pulse' && result.has(key)) {
      errors.push({ code: 'scene-params', message: 'duplicate pulse parameter', pos: posAt(keyStart) })
    }
    result.set(key, { value, pos: valuePos })
  }
  return result
}

function countWords(runs: readonly Run[], strings: readonly string[]): number {
  let count = 0
  for (const run of runs) {
    const text = strings[run.text]
    if (text === undefined) continue
    const trimmed = text.trim()
    if (trimmed.length === 0) continue
    count += trimmed.split(/\s+/).length
  }
  return count
}

class ChapterCompiler {
  readonly input: CompileChapterInput
  readonly errors: CompileError[] = []
  readonly strings: string[]
  readonly stringMap: Map<string, number>
  readonly exprs: Int16Array[] = []
  readonly exprMap = new Map<string, number>()
  readonly blocks: Block[] = []
  readonly blockById = new Map<BlockId, { block: Block; pos: Position }>()
  readonly scenes: Scene[] = []
  readonly cues: Cue[] = []
  readonly mods: Mod[] = []
  readonly blockPos = new Map<string, Position>()
  readonly scenePos = new Map<string, Position>()
  readonly modPos: Position[] = []
  private nextBlockIndex = 0
  private synthIdCounter = 0

  constructor(input: CompileChapterInput) {
    this.input = input
    this.strings = input.symbols.strings
    if (input.symbols.stringIndex !== undefined) {
      this.stringMap = input.symbols.stringIndex
    } else {
      this.stringMap = new Map<string, number>()
      for (let i = 0; i < this.strings.length; i++) {
        const entry = this.strings[i]
        if (entry !== undefined) this.stringMap.set(entry, i)
      }
      input.symbols.stringIndex = this.stringMap
    }
    this.internExpr(Int16Array.from([OP_TRUE]))
  }

  internString(value: string): number {
    const existing = this.stringMap.get(value)
    if (existing !== undefined) return existing
    const idx = this.strings.length
    this.strings.push(value)
    this.stringMap.set(value, idx)
    return idx
  }

  internExpr(program: Int16Array): ExprRef {
    const key = Array.from(program).join(',')
    const existing = this.exprMap.get(key)
    if (existing !== undefined) return existing
    const idx = this.exprs.length
    this.exprs.push(program)
    this.exprMap.set(key, idx)
    return idx
  }

  compileCondition(source: string, pos: Position): ExprRef | undefined {
    const result = compileExpr(source, this.input.symbols, pos)
    if (result.program === null || result.errors.length > 0) {
      for (const err of result.errors) {
        this.errors.push({ code: 'expr-error', message: err.message, pos: err.pos })
      }
      return undefined
    }
    return this.internExpr(result.program)
  }

  combineWhen(outer: ExprRef | undefined, inner: ExprRef | undefined, pos: Position): ExprRef | undefined {
    if (outer === undefined) return inner
    if (inner === undefined) return outer
    if (outer === 0) return inner
    if (inner === 0) return outer
    if (outer === inner) return outer
    const left = this.exprs[outer]
    const right = this.exprs[inner]
    if (left === undefined || right === undefined) return inner
    if (left.length + right.length + 1 > EXPR_MAX_LENGTH) {
      this.errors.push({
        code: 'expr-error',
        message: `combined expression exceeds EXPR_MAX_LENGTH (${EXPR_MAX_LENGTH})`,
        pos,
      })
      return undefined
    }
    const merged = new Int16Array(left.length + right.length + 1)
    merged.set(left, 0)
    merged.set(right, left.length)
    merged[left.length + right.length] = OP_AND
    if (simulatedPeakStack(merged) > EXPR_MAX_STACK) {
      this.errors.push({
        code: 'expr-error',
        message: `combined expression exceeds EXPR_MAX_STACK (${EXPR_MAX_STACK})`,
        pos,
      })
      return undefined
    }
    return this.internExpr(merged)
  }

  lowerInline(nodes: readonly InlineNode[], ctx: RunContext, out: Run[]): void {
    for (const node of nodes) {
      switch (node.kind) {
        case 'text': {
          const run: Run = { text: this.internString(node.text) }
          if (ctx.when !== undefined) run.when = ctx.when
          if (ctx.decayStage !== undefined) run.decayStage = ctx.decayStage
          if (ctx.tempo !== undefined) run.tempo = ctx.tempo
          out.push(run)
          break
        }
        case 'word': {
          if (this.input.glossary === undefined) {
            this.errors.push({
              code: 'glossary-error',
              message: `glossary table is required to resolve {w ${node.word.text}${node.form === null ? '' : `.${node.form.text}`}}`,
              pos: node.pos,
            })
            break
          }
          const resolved = resolveGlossaryRef(this.input.glossary, node.word.text, node.form?.text ?? null)
          if (!resolved.ok) {
            this.errors.push({
              code: 'glossary-error',
              message: resolved.message,
              pos: resolved.code === 'missing-form' && node.form !== null ? node.form.pos : node.word.pos,
            })
            break
          }
          const run: Run = {
            text: this.internString(resolved.ref.text),
            word: resolved.ref.wordIndex,
            wordForm: resolved.ref.formIndex,
          }
          if (ctx.when !== undefined) run.when = ctx.when
          if (ctx.decayStage !== undefined) run.decayStage = ctx.decayStage
          if (ctx.tempo !== undefined) run.tempo = ctx.tempo
          out.push(run)
          break
        }
        case 'show': {
          const ref = this.compileCondition(`card.${node.card.text}`, node.card.pos)
          const when = this.combineWhen(ctx.when, ref, node.pos)
          this.lowerInline(node.children, { ...ctx, when }, out)
          break
        }
        case 'hide': {
          const ref = this.compileCondition(`not card.${node.card.text}`, node.card.pos)
          const when = this.combineWhen(ctx.when, ref, node.pos)
          this.lowerInline(node.children, { ...ctx, when }, out)
          break
        }
        case 'alt': {
          const firstRef = this.compileCondition(`card.${node.card.text}`, node.card.pos)
          const secondRef = this.compileCondition(`not card.${node.card.text}`, node.card.pos)
          const first = node.variants[0]
          const second = node.variants[1]
          if (first !== undefined) {
            this.lowerInline(first, { ...ctx, when: this.combineWhen(ctx.when, firstRef, node.pos) }, out)
          }
          if (second !== undefined) {
            this.lowerInline(second, { ...ctx, when: this.combineWhen(ctx.when, secondRef, node.pos) }, out)
          }
          break
        }
        case 'decay': {
          for (let i = 0; i < node.stages.length; i++) {
            const stage = node.stages[i]
            if (stage !== undefined) this.lowerInline(stage, { ...ctx, decayStage: i }, out)
          }
          break
        }
        case 'if': {
          const ref = this.compileCondition(node.expr.text, node.expr.pos)
          const when = this.combineWhen(ctx.when, ref, node.pos)
          this.lowerInline(node.children, { ...ctx, when }, out)
          break
        }
        case 'tempo': {
          this.lowerInline(node.children, { ...ctx, tempo: 'word' }, out)
          break
        }
      }
    }
  }

  private lowerParagraph(
    paragraph: ParagraphNode,
    kind: BlockKind,
    core: boolean,
    optional: boolean,
    themes: number,
  ): Block {
    const runs: Run[] = []
    this.lowerInline(paragraph.children, { when: undefined, decayStage: undefined, tempo: undefined }, runs)
    const id = paragraph.id?.value ?? `_${this.synthIdCounter++}`
    const block: Block = {
      id,
      index: this.nextBlockIndex++,
      kind: paragraph.speaker !== null && kind === 'p' ? 'line' : kind,
      core,
      optional,
      themes,
      wordCount: countWords(runs, this.strings),
      runs,
    }
    if (paragraph.speaker !== null && this.input.speakers !== undefined) {
      const idx = this.input.speakers.get(paragraph.speaker.name)
      if (idx !== undefined) block.speaker = idx
    }
    return block
  }

  lowerBlocks(
    nodes: readonly (BlockNode | LayerBlockNode)[],
    kind: BlockKind,
    core: boolean,
    optional: boolean,
    themes: number,
    out: Block[],
    registerTargets: boolean,
  ): void {
    for (const node of nodes) {
      if (node.kind === 'paragraph') {
        const block = this.lowerParagraph(node, kind, core, optional, themes)
        out.push(block)
        this.blockPos.set(block.id, node.id?.pos ?? node.pos)
        if (registerTargets && node.id !== null) {
          this.blockById.set(block.id, { block, pos: node.id.pos })
        }
      } else if (node.kind === 'core') {
        this.lowerBlocks(node.children, kind, true, optional, themes, out, registerTargets)
      } else if (node.kind === 'optional') {
        this.lowerBlocks(node.children, kind, core, true, themes, out, registerTargets)
      } else if (node.kind === 'print') {
        continue
      } else if (node.kind === 'lock' && this.input.rejectLocks) {
        this.errors.push({ code: 'unprotected-lock', message: 'Locked text requires a separate key', pos: node.pos })
      } else {
        const nextKind = CONTAINER_BLOCK_KIND.get(node.kind) ?? kind
        this.lowerBlocks(node.children, nextKind, core, optional, themes, out, registerTargets)
      }
    }
  }

  compileSceneParams(params: RawText, firstBlock: number): { scene: Scene; pulse: boolean } {
    const kv = parseKeyValues(params, this.errors)
    const idEntry = kv.get('id')
    let id = ''
    if (idEntry === undefined || idEntry.value.length === 0) {
      this.errors.push({ code: 'scene-params', message: '::scene requires id=<chNN.sNN>', pos: params.pos })
    } else if (!SCENE_ID_PATTERN.test(idEntry.value)) {
      this.errors.push({ code: 'scene-params', message: `invalid scene id "${idEntry.value}"`, pos: idEntry.pos })
      id = idEntry.value
    } else {
      id = idEntry.value
    }

    const moodEntry = kv.get('mood')
    const moodText = moodEntry?.value ?? ''
    const mood = this.internString(moodText)

    const paceEntry = kv.get('pace')
    let pace: Pace = 'para'
    if (paceEntry !== undefined) {
      if (VALID_PACE.has(paceEntry.value)) pace = paceEntry.value as Pace
      else this.errors.push({ code: 'scene-params', message: `invalid pace "${paceEntry.value}"`, pos: paceEntry.pos })
    }

    let themes = 0
    const themesEntry = kv.get('themes')
    if (themesEntry !== undefined && this.input.themes !== undefined) {
      for (const name of themesEntry.value.split(',')) {
        const trimmed = name.trim()
        const bit = this.input.themes.get(trimmed)
        if (bit !== undefined && bit >= 0 && bit < 32) themes |= 1 << bit
      }
    }

    let decay: DecayRule = { kind: 'none' }
    const decayEntry = kv.get('decay')
    if (decayEntry !== undefined && decayEntry.value !== 'none') {
      if (decayEntry.value.startsWith('visits:')) {
        const step = Number(decayEntry.value.slice('visits:'.length))
        if (!Number.isInteger(step) || step < 1) {
          this.errors.push({ code: 'scene-params', message: `invalid decay rule "${decayEntry.value}"`, pos: decayEntry.pos })
        } else {
          decay = { kind: 'visits', step }
        }
      } else if (decayEntry.value.startsWith('chapter:')) {
        const chapter = decayEntry.value.slice('chapter:'.length)
        if (!CHAPTER_ID_PATTERN.test(chapter)) {
          this.errors.push({ code: 'scene-params', message: `invalid decay chapter "${chapter}"`, pos: decayEntry.pos })
        } else {
          decay = { kind: 'chapter', chapter }
        }
      } else {
        this.errors.push({ code: 'scene-params', message: `invalid decay rule "${decayEntry.value}"`, pos: decayEntry.pos })
      }
    }

    const scene: Scene = { id, firstBlock, blockCount: 0, mood, pace, themes, decay }
    const povEntry = kv.get('pov')
    if (povEntry !== undefined && this.input.speakers !== undefined) {
      const pov = this.input.speakers.get(povEntry.value)
      if (pov !== undefined) scene.pov = pov
    }
    const ambienceEntry = kv.get('ambience')
    if (ambienceEntry !== undefined && ambienceEntry.value.length > 0) {
      scene.ambience = this.internString(ambienceEntry.value)
    }
    const pulse = kv.get('pulse')
    if (pulse !== undefined && pulse.value !== 'true' && pulse.value !== 'false') {
      this.errors.push({ code: 'scene-params', message: 'pulse must be true or false', pos: pulse.pos })
    }
    return { scene, pulse: pulse?.value === 'true' }
  }

  run(parsedScenes: ChapterParseResult): CompileChapterResult {
    for (const err of parsedScenes.errors) {
      this.errors.push({ code: 'parse-error', message: err.message, pos: err.pos })
    }

    for (const fileNode of parsedScenes.files) {
      for (const child of fileNode.children) {
        if (child.kind === 'scene') {
          const firstBlock = this.blocks.length
          const { scene, pulse } = this.compileSceneParams(child.params, firstBlock)
          if (scene.id.length > 0) this.scenePos.set(scene.id, child.pos)
          this.lowerBlocks(child.children, 'p', false, false, scene.themes, this.blocks, true)
          scene.blockCount = this.blocks.length - firstBlock
          this.scenes.push(scene)
          const moodText = this.strings[scene.mood] ?? ''
          if (moodText.length > 0) this.cues.push({ kind: 'mood', block: firstBlock, value: scene.mood })
          if (scene.ambience !== undefined) this.cues.push({ kind: 'ambience', block: firstBlock, value: scene.ambience })
          if (pulse && scene.blockCount > 0) {
            this.cues.push({ kind: 'pulse', block: firstBlock, value: this.internString('true') })
          }
        } else {
          this.lowerBlocks([child], 'p', false, false, 0, this.blocks, true)
        }
      }
    }

    const conflictKeys = new Map<string, Position>()
    for (const layerSource of this.input.layers ?? []) {
      const parsedLayer = parseLayerBmd(layerSource.source, layerSource.file)
      for (const err of parsedLayer.errors) {
        this.errors.push({ code: 'layer-error', message: err.message, pos: err.pos })
      }
      if (parsedLayer.layer === null) continue
      const layerNode = parsedLayer.layer
      const whenRef = this.compileCondition(layerNode.when.text, layerNode.when.pos)
      if (whenRef === undefined) continue

      for (const op of layerNode.ops) {
        const targetEntry = this.blockById.get(op.target.value)
        if (targetEntry === undefined) {
          this.errors.push({
            code: 'missing-target',
            message: `target block ^${op.target.value} does not exist in chapter ${this.input.chapterId}`,
            pos: op.target.pos,
          })
          continue
        }
        const target = targetEntry.block
        if (target.core && layerNode.layer === 'time') {
          this.errors.push({
            code: 'time-modifies-core',
            message: `time layer cannot modify core block ^${op.target.value}`,
            pos: op.pos,
          })
        }
        if (target.core && op.kind === 'remove') {
          this.errors.push({
            code: 'core-remove',
            message: `cannot remove core block ^${op.target.value}`,
            pos: op.pos,
          })
        }

        const modBlocks: Block[] = []
        if (op.kind !== 'remove') {
          this.lowerBlocks(op.children, 'p', false, false, target.themes, modBlocks, false)
        }
        if (target.core && op.kind === 'replace' && modBlocks.some((block) => !block.core)) {
          this.errors.push({
            code: 'core-replace',
            message: `core block ^${op.target.value} can only be replaced by core blocks`,
            pos: op.pos,
          })
        }
        if (op.kind === 'replace' || op.kind === 'remove') {
          const key = `${op.target.value}\0${layerNode.layer}\0${layerNode.priority}`
          const previous = conflictKeys.get(key)
          if (previous !== undefined) {
            this.errors.push({
              code: 'mod-conflict',
              message: `conflicting ${op.kind} on ^${op.target.value} in layer "${layerNode.layer}" with priority ${layerNode.priority}, first at ${formatPosition(previous)}`,
              pos: op.pos,
            })
          } else {
            conflictKeys.set(key, op.pos)
          }
        }

        const mod: Mod = {
          layer: layerNode.layer as Layer,
          priority: layerNode.priority,
          when: whenRef,
          op: op.kind,
          target: op.target.value,
        }
        if (op.kind !== 'remove') mod.blocks = modBlocks
        this.mods.push(mod)
        this.modPos.push(op.pos)
      }
    }

    this.errors.sort(compareErrors)
    if (this.errors.length > 0) return { chapter: null, errors: this.errors }
    return {
      chapter: {
        format: IR_FORMAT,
        chapterId: this.input.chapterId,
        contentVersion: this.input.contentVersion,
        strings: this.strings.slice(),
        exprs: this.exprs.map((expr) => expr.slice()),
        scenes: this.scenes,
        blocks: this.blocks,
        mods: this.mods,
        cues: this.cues,
      },
      sourceMap: {
        blockPos: this.blockPos,
        scenePos: this.scenePos,
        modPos: this.modPos,
      },
      errors: [],
    }
  }
}

export function compileChapter(input: CompileChapterInput): CompileChapterResult {
  return compileParsedChapter(input, parseChapter(input.scenes))
}

export function compileParsedChapter(input: CompileChapterInput, parsed: ChapterParseResult): CompileChapterResult {
  return new ChapterCompiler(input).run(parsed)
}
