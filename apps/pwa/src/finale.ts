import { decodeChapterLog } from '@gbe/core'
import { LOG_FLAG_SEEN, type CompiledChapter, type SaveFile } from '@gbe/format'
import type { PwaMeta } from './ir-decode.ts'
import type { ReadingSession } from './reading.ts'
import { mountSceneExchange } from './scene-exchange.ts'
import { renderPortrait } from './portrait.ts'

interface FinaleOptions {
  chapter: CompiledChapter
  meta: PwaMeta
  session: ReadingSession
  chapterBlocks: readonly (readonly string[])[] | undefined
  last: boolean
  save: SaveFile
  getSave(): SaveFile
  restart(): Promise<void>
}

function showCoverage(panel: HTMLElement, options: FinaleOptions) {
  const { save, chapterBlocks, meta } = options
  if (save.settings.log && chapterBlocks) {
    const seen = new Set<string>()
    for (const record of save.chapters) {
      const { log } = decodeChapterLog(record)
      if (!log) continue
      record.blocks.forEach((id, i) => {
        if ((log.flags[i] ?? 0) & LOG_FLAG_SEEN) seen.add(id)
      })
    }
    let total = 0
    let read = 0
    for (const blocks of chapterBlocks) {
      for (const id of blocks) {
        total++
        if (seen.has(id)) read++
      }
    }
    if (total) {
      const share = document.createElement('p')
      const percent = Math.round(read * 100 / total)
      share.appendChild(document.createTextNode(`Открыто абзацев основного текста — ${read} из ${total} (${percent} %).`))
      panel.appendChild(share)
    }
  }
  const parts = Object.values(save.cardsByPart)
  const heading = document.createElement('h3')
  heading.appendChild(document.createTextNode('Карты в прочитанных частях'))
  const list = document.createElement('ul')
  for (const card of meta.deck.cards) {
    const title = card.title[save.settings.locale] ?? card.title[meta.defaultLocale] ?? card.id
    const selected = parts.reduce((count, cards) => count + Number(cards.includes(card.id)), 0)
    const item = document.createElement('li')
    item.appendChild(document.createTextNode(`${title} — ${selected} из ${parts.length}`))
    list.appendChild(item)
  }
  panel.append(heading, list)
}

export function renderFinale(panel: HTMLElement, options: FinaleOptions) {
  const { chapter, meta, session, last, save, getSave, restart } = options
  if (last) {
    const heading = document.createElement('h2')
    heading.appendChild(document.createTextNode('После финала'))
    panel.appendChild(heading)
    renderPortrait(panel, chapter, meta, save, session.visit.log)
    showCoverage(panel, options)
  }
  if (save.settings.log && session.logging) mountSceneExchange(panel, chapter, meta, session, getSave)
  if (!last) return
  const details = document.createElement('details')
  const summary = document.createElement('summary')
  summary.appendChild(document.createTextNode('Прочитать заново'))
  const note = document.createElement('p')
  note.appendChild(document.createTextNode('Позиция, ответы и выбор карт сбросятся. Выделения, журнал и открытые замки сохранятся. Все карты станут доступны.'))
  const start = document.createElement('button')
  start.type = 'button'
  start.className = 'gbe-button'
  start.appendChild(document.createTextNode('Начать новое прохождение'))
  start.addEventListener('click', () => {
    start.disabled = true
    void restart().catch(() => {
      start.disabled = false
      note.replaceChildren(document.createTextNode('Не удалось открыть первую главу. Попробуйте ещё раз.'))
    })
  })
  details.append(summary, note, start)
  panel.appendChild(details)
}

export function nextRun(save: SaveFile): SaveFile {
  if (!Number.isSafeInteger(save.runN + 1)) throw new Error('invalid-run')
  return {
    ...save, runN: save.runN + 1, cardsByPart: {}, facts: {}, laws: {}, position: null, lastOpenedAt: 0,
  }
}
