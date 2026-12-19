import { IR_FORMAT, OP_TRUE } from '@gbe/format'
import type { CompiledChapter, DeckSource, LawSource, ThemeSource } from '@gbe/format'
import { describe, expect, it } from 'vitest'
import {
  compileChapter,
  createExprSymbols,
  formatLintDiagnostic,
  lintBook,
  lintChapter,
} from '../src/index.ts'

function makeDeck(ids: readonly string[], excludes: Readonly<Record<string, readonly string[]>> = {}): DeckSource {
  return {
    format: 1,
    availableByPart: { '01': ids.length },
    cards: ids.map((id) => ({
      id,
      group: 'text',
      affectsText: true,
      unlockPart: 1,
      excludes: [...(excludes[id] ?? [])],
      title: { ru: id },
      blurb: { ru: id },
      preview: `previews/${id}.bmd`,
      presentationClass: null,
      audioBus: null,
    })),
  }
}

const ONE_LAW: readonly LawSource[] = [{ id: 'axis', values: ['alpha', 'beta'], title: { ru: 'Ось' } }]

function compileOne(
  source: string,
  deck: DeckSource,
  laws: readonly LawSource[] = ONE_LAW,
  layers: readonly { file: string; source: string }[] = [],
  chapterId = 'ch01',
) {
  const result = compileChapter({
    chapterId,
    contentVersion: 1,
    scenes: [{ file: `${chapterId}.bmd`, source }],
    layers,
    symbols: createExprSymbols(
      deck.cards.map((c) => c.id),
      laws,
    ),
  })
  expect(result.errors).toEqual([])
  return { chapter: result.chapter!, sourceMap: result.sourceMap! }
}

describe('linter punctuation and structural checks', () => {
  it('flags Russian punctuation errors on span boundaries with exact file:line', () => {
    const deck = makeDeck(['extra'])
    const source = [
      '::scene{id=ch01.s01}',
      '',
      'Слово{+extra: , да}. ^p001',
      '',
      'Повтор,, точка. ^p002',
      '',
      'Конец.{+extra:Начало} ^p003',
      '',
      'Скобка (текст ) и кавычки «слово ». ^p004',
      '',
      '@speaker — ^p005',
      '',
    ].join('\n')
    const { chapter, sourceMap } = compileOne(source, deck)
    const report = lintChapter({ chapter, deck, laws: ONE_LAW, defaultLocale: 'ru', sourceMap })

    const codes = report.errors.map((e) => `${e.pos.file}:${e.pos.line}:${e.code}`)
    expect(codes).toContain('ch01.bmd:3:space-before-punct')
    expect(codes).toContain('ch01.bmd:5:double-punct')
    expect(codes).toContain('ch01.bmd:7:missing-space-after-sentence')
    expect(codes).toContain('ch01.bmd:9:space-before-punct')
    expect(codes).toContain('ch01.bmd:11:empty-dialogue-dash')
  })

  it('allows valid ellipsis (... and …) and expressive !? / ?!', () => {
    const deck = makeDeck([])
    const source = [
      '::scene{id=ch01.s01}',
      '',
      'Он замолчал... Потом добавил… Неужели?! Правда!? ^ok01',
      '',
    ].join('\n')
    const { chapter, sourceMap } = compileOne(source, deck, [])
    const report = lintChapter({ chapter, deck, laws: [], defaultLocale: 'ru', sourceMap })
    expect(report.diagnostics.map(formatLintDiagnostic)).toEqual([])
  })

  it('detects empty scene in a specific card variant', () => {
    const deck = makeDeck(['brief'])
    const source = [
      '::scene{id=ch01.s01}',
      '',
      'Неизменный абзац. ^s001',
      '',
      '::scene{id=ch01.s02}',
      '',
      '{-brief: Этот абзац пропадает при brief.} ^s002',
      '',
    ].join('\n')
    const { chapter, sourceMap } = compileOne(source, deck, [])
    const report = lintChapter({ chapter, deck, laws: [], defaultLocale: 'ru', sourceMap })
    expect(report.errors.some((e) => e.code === 'empty-scene' && e.sceneId === 'ch01.s02' && e.pos.line === 5)).toBe(true)
  })

  it('detects missing core block even on synthetic IR bypassing merge checks', () => {
    const deck = makeDeck([])
    const synthetic: CompiledChapter = {
      format: IR_FORMAT,
      chapterId: 'ch01',
      contentVersion: 1,
      strings: ['   '],
      exprs: [Int16Array.from([OP_TRUE])],
      scenes: [],
      blocks: [
        { id: 'c001', index: 0, kind: 'p', core: true, optional: false, themes: 0, wordCount: 0, runs: [{ text: 0 }] },
      ],
      mods: [],
      cues: [],
    }
    const report = lintChapter({ chapter: synthetic, deck, laws: [], defaultLocale: 'ru' })
    expect(report.errors.some((e) => e.code === 'missing-core' && e.blockId === 'c001')).toBe(true)
  })
})

describe('linter local predicates and pairwise fallback', () => {
  it('enumerates <= 8 predicates exhaustively and catches hidden punctuation bug', () => {
    const deck = makeDeck(['notes'])
    const source = [
      '::scene{id=ch01.s01}',
      '',
      'Начало{if seen.a001 and marked.a001 and fact.flag and run.n == 2 and time.season == autumn: , сбой}. ^b001',
      '',
    ].join('\n')
    const { chapter, sourceMap } = compileOne(source, deck, [])
    const report = lintChapter({ chapter, deck, laws: [], defaultLocale: 'ru', sourceMap })
    expect(report.localGroupsChecked).toBe(1)
    expect(report.warnings).toEqual([])
    expect(report.errors.some((e) => e.code === 'space-before-punct' && e.blockId === 'b001')).toBe(true)
  })

  it('switches to deterministic pairwise coverage above 8 predicates with warning', () => {
    const deck = makeDeck([])
    const source = [
      '::scene{id=ch01.s01}',
      '',
      'Текст{if seen.p001 and seen.p002 and seen.p003 and seen.p004 and marked.p005 and marked.p006 and fact.f1 and copied.ch01 and run.n == 2: ещё}. ^pw01',
      '',
    ].join('\n')
    const { chapter, sourceMap } = compileOne(source, deck, [])
    const report = lintChapter({ chapter, deck, laws: [], defaultLocale: 'ru', sourceMap })
    expect(report.warnings.some((w) => w.code === 'pairwise-fallback' && w.blockId === 'pw01')).toBe(true)
  })
})

describe('whole-book dataflow, sensitive themes and card word cost', () => {
  it('reports missing fact source, forward seen reference, unset fact fallback and sensitive reproach', () => {
    const deck = makeDeck(['notes', 'brief'])
    const themes: readonly ThemeSource[] = [{ id: 'loss', title: { ru: 'Потеря' }, sensitive: true }]

    const ch1 = compileOne(
      [
        '::scene{id=ch01.s01}',
        '',
        'База. {+notes: Три лишних слова.}{-brief: Две.} ^k001',
        '',
        '{if fact.missing: Только при факте.} ^k002',
        '',
        '{if seen.k099: Ссылка вперёд.} ^k003',
        '',
      ].join('\n'),
      deck,
      [],
      [],
      'ch01',
    )

    const ch2 = compileOne(
      ['::scene{id=ch02.s01}', '', 'Будущий блок. ^k099', ''].join('\n'),
      deck,
      [],
      [],
      'ch02',
    )

    const report = lintBook({
      chapters: [
        {
          chapter: ch1.chapter,
          sourceMap: ch1.sourceMap,
          portraitChecks: [
            {
              blockId: 'p001',
              themeIds: ['loss'],
              text: 'Ты виноват в этой потере.',
              pos: { file: 'portrait/p001.bmd', line: 4, col: 1 },
            },
          ],
        },
        { chapter: ch2.chapter, sourceMap: ch2.sourceMap },
      ],
      deck,
      laws: [],
      themes,
      defaultLocale: 'ru',
    })

    expect(report.errors.some((e) => e.code === 'missing-fact-source' && e.blockId === 'k002')).toBe(true)
    expect(report.warnings.some((w) => w.code === 'unset-fact-fallback' && w.blockId === 'k002')).toBe(true)
    expect(report.errors.some((e) => e.code === 'missing-seen-source' && e.blockId === 'k003')).toBe(true)
    expect(report.errors.some((e) => e.code === 'sensitive-reproach' && e.pos.file === 'portrait/p001.bmd')).toBe(true)

    const notesCost = report.chapters[0]?.cardCosts.find((c) => c.cardId === 'notes')
    const briefCost = report.chapters[0]?.cardCosts.find((c) => c.cardId === 'brief')
    expect(notesCost).toEqual({ cardId: 'notes', addedWords: 3, removedWords: 0, netWords: 3, covered: true })
    expect(briefCost).toEqual({ cardId: 'brief', addedWords: 0, removedWords: 1, netWords: -1, covered: true })
    expect(report.cardCoverage['notes']).toEqual(['ch01'])
    expect(report.cardCoverage['brief']).toEqual(['ch01'])
  })
})

describe('global matrix timing on 9-card synthetic chapter', () => {
  it('evaluates full 9-card matrix (up to 4 096 variants) and records timing', () => {
    const cards = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9'] as const
    const deck = makeDeck(cards)
    const laws: readonly LawSource[] = [{ id: 'axis', values: ['alpha', 'beta'], title: { ru: 'Ось' } }]
    const source = [
      '::scene{id=ch01.s01 mood=calm pace=para}',
      '',
      '::core',
      'Базовый обязательный абзац.{+c1: Один.}{+c2: Два.}{+c3: Три.} ^m001',
      '::end',
      '',
      'Второй абзац.{+c4: Четыре.}{+c5: Пять.}{+c6: Шесть.}{+c7: Семь.} ^m002',
      '',
      'Третий абзац.{+c8: Восемь.}{+c9: Девять.}{if law.axis == alpha: Альфа.}{if law.axis == beta: Бета.} ^m003',
      '',
      '{decay: Стадия ноль. | Стадия один. | Стадия два.}{if time.night: Ночь.} ^m004',
      '',
    ].join('\n')

    const { chapter, sourceMap } = compileOne(source, deck, laws)
    const report = lintChapter({ chapter, deck, laws, defaultLocale: 'ru', sourceMap })
    expect(report.errors.map(formatLintDiagnostic)).toEqual([])
    expect(report.matrix.variantsChecked).toBe(2048)
    expect(report.matrix.durationMs).toBeGreaterThanOrEqual(0)
    console.info(`lint matrix 9-card benchmark: variants=${report.matrix.variantsChecked}/${report.matrix.theoreticalVariants} time=${report.matrix.durationMs}ms`)
  })
})
