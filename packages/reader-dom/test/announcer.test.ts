import { describe, expect, it } from 'vitest'
import type { ResolvedBlock, ResolvedChapter, ResolvedRun } from '@gbe/format'
import { createLiveAnnouncer, DEFAULT_VIRTUALIZE_ABOVE_BLOCKS, renderChapter } from '../src/index.ts'
import { asDocument, asElement, FakeDocument, FakeElement } from './fake-dom.ts'

describe('createLiveAnnouncer', () => {
  it('creates a polite sr-only live region without inline styles and emits typed announcements', () => {
    const doc = new FakeDocument()
    const root = new FakeElement('main')
    const announcer = createLiveAnnouncer(asElement(root), { doc: asDocument(doc) })
    const el = announcer.element as unknown as FakeElement

    expect(el.classList.contains('gbe-sr-only')).toBe(true)
    expect(el.getAttribute('role')).toBe('status')
    expect(el.getAttribute('aria-live')).toBe('polite')
    expect(el.getAttribute('aria-atomic')).toBe('true')
    expect(el.getAttribute('style')).toBeNull()

    announcer.announceCardChange('выбрано 3')
    expect(el.textContent).toBe('Карты: выбрано 3')

    announcer.announceCardChange('выбрано 3')
    expect(el.textContent).toBe('Карты: выбрано 3\u00A0')

    announcer.announceLockState('opened', 'дверь')
    expect(el.textContent).toBe('Замок открыт: дверь')

    announcer.announceLockState('error')
    expect(el.textContent).toBe('Ответ не подошёл')

    announcer.announceInterrogation('свидетель')
    expect(el.textContent).toBe('Допрос: свидетель')

    announcer.announceTextMutation('абзац')
    expect(el.textContent).toBe('Текст изменился: абзац')

    announcer.announceAudioCue('ambience', 'дождь')
    expect(el.textContent).toBe('Фоновый звук: дождь')

    announcer.announceAudioCue('pulse', 'спокойный ритм')
    expect(el.textContent).toBe('Ритм и пульс: спокойный ритм')

    announcer.dispose()
    expect(root.children).toHaveLength(0)
  })
})

describe('renderChapter screenReaderMode', () => {
  it('disables virtualization above threshold and adds sr-only prefix to ghost runs', () => {
    const doc = new FakeDocument()
    const container = new FakeElement('article')
    const count = DEFAULT_VIRTUALIZE_ABOVE_BLOCKS + 5
    const blocks: ResolvedBlock[] = []
    const runs: ResolvedRun[] = []
    for (let i = 0; i < count; i++) {
      blocks.push({
        id: `b${String(i).padStart(3, '0')}`,
        source: i,
        kind: 'p',
        core: true,
        speaker: -1,
        runStart: i,
        runCount: 1,
      })
      runs.push({
        text: i === 0 ? 'Старая фраза.' : `Абзац ${i}.`,
        word: -1,
        tempo: false,
        ghost: i === 0,
      })
    }
    const resolved: ResolvedChapter = {
      chapterId: 'ch01',
      blocks,
      runs,
      blockCount: count,
      runCount: count,
      rootClasses: [],
      cues: [],
    }

    const rendered = renderChapter(asElement(container), resolved, {
      doc: asDocument(doc),
      screenReaderMode: true,
    })
    expect(rendered.virtualized).toBe(false)
    expect(container.children).toHaveLength(count)
    expect(container.children[0]?.textContent).toBe('Прежняя версия: Старая фраза.')
  })
})
