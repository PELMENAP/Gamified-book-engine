import { describe, expect, it } from 'vitest'
import { IR_FORMAT, OP_TRUE } from '@gbe/format'
import { decodeStudioPayload } from './studio-decoder.ts'

describe('studio-decoder', () => {
  it('decodes a valid studio payload and fails closed on invalid JSON or IR', () => {
    const valid = {
      bookId: 'fixture',
      title: 'Тест',
      defaultLocale: 'ru',
      locales: ['ru'],
      contentVersion: 1,
      chapters: ['ch01'],
      chapterId: 'ch01',
      deck: { format: 1, availableByPart: { '01': 4 }, cards: [] },
      laws: [],
      glossary: null,
      chapter: {
        format: IR_FORMAT,
        chapterId: 'ch01',
        contentVersion: 1,
        strings: ['neutral', 'Текст.'],
        exprs: [[OP_TRUE]],
        scenes: [{ id: 's01', firstBlock: 0, blockCount: 1, mood: 0, pace: 'para', themes: 0, decay: { kind: 'none' } }],
        blocks: [{ id: 'ab12', index: 0, kind: 'p', core: true, optional: false, themes: 0, wordCount: 1, runs: [{ text: 1 }] }],
        mods: [],
        cues: [],
      },
      compileErrors: [],
      lint: {
        diagnostics: [],
        errorsCount: 0,
        warningsCount: 0,
        matrix: { theoreticalVariants: 1, variantsChecked: 1, skippedExcluded: 0, durationMs: 1 },
        cardCosts: [],
        localGroupsChecked: 0,
      },
      maxDecayStage: 0,
      builtAtMs: 1000,
    }

    const ok = decodeStudioPayload(JSON.stringify(valid))
    expect(ok.error).toBeNull()
    expect(ok.value?.chapter?.exprs[0]).toBeInstanceOf(Int16Array)

    expect(decodeStudioPayload('{broken').value).toBeNull()
    expect(decodeStudioPayload([]).value).toBeNull()
    expect(decodeStudioPayload({ ...valid, chapter: { ...valid.chapter, format: IR_FORMAT + 1 } }).value).toBeNull()
  })
})
