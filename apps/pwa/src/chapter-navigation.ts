import type { ReadingPosition, SaveFile } from '@gbe/format'

export function findSavedChapter(
  blocks: readonly (readonly string[])[] | undefined,
  position: ReadingPosition | null,
  fallback: number,
): number {
  if (!blocks || !position) return fallback
  const index = blocks.findIndex((ids) => ids.includes(position.block))
  return index < 0 ? fallback : index
}

function survivingNeighbor(
  previous: readonly string[], index: number, current: ReadonlySet<string>,
): string | undefined {
  for (let i = index + 1; i < previous.length; i++) {
    const id = previous[i]
    if (id !== undefined && current.has(id)) return id
  }
  for (let i = index - 1; i >= 0; i--) {
    const id = previous[i]
    if (id !== undefined && current.has(id)) return id
  }
  return undefined
}

export function resolveSavedPosition(
  save: Pick<SaveFile, 'position' | 'chapters'>,
  chapterBlocks: readonly (readonly string[])[] | undefined,
  chapterOrder: readonly string[] | undefined,
): ReadingPosition | null {
  const { position } = save
  if (!position || !chapterBlocks?.length || !chapterOrder || chapterOrder.length !== chapterBlocks.length) return position
  if (findSavedChapter(chapterBlocks, position, -1) >= 0) return position

  let record: SaveFile['chapters'][number] | undefined
  let index = -1
  for (const chapter of save.chapters) {
    if (record && chapter.contentVersion < record.contentVersion) continue
    const at = chapter.blocks.indexOf(position.block)
    if (at < 0) continue
    record = chapter
    index = at
  }
  if (!record) return null

  const sameChapter = chapterBlocks[chapterOrder.indexOf(record.chapter)]
  if (sameChapter?.length) {
    const block = survivingNeighbor(record.blocks, index, new Set(sameChapter))
    if (block !== undefined) return { block, offset: 0 }
  }
  const remaining = new Set<string>()
  for (const blocks of chapterBlocks) {
    for (const id of blocks) remaining.add(id)
  }
  const block = survivingNeighbor(record.blocks, index, remaining) ?? sameChapter?.[0]
  return block === undefined ? null : { block, offset: 0 }
}

export function mountChapterNavigation(
  host: HTMLElement,
  index: number,
  count: number,
  paged: boolean,
  move: (target: number) => Promise<void>,
): HTMLElement {
  const body = document.createElement('div')
  body.className = 'gbe-chapter'
  if (count < 2) {
    host.setAttribute('aria-label', 'Текст главы')
    host.replaceChildren(body)
    return body
  }
  const label = `Глава ${index + 1} из ${count}`
  host.setAttribute('aria-label', label)
  const progress = document.createElement(paged && index === 0 ? 'p' : 'span')
  progress.appendChild(document.createTextNode(label))
  if (paged && index === 0) {
    progress.className = 'gbe-note'
    host.replaceChildren(body, progress)
    return body
  }
  const controls = document.createElement('nav')
  controls.className = 'gbe-toolbar'
  controls.setAttribute('aria-label', 'Главы книги')
  const addButton = (text: string, target: number): void => {
    const button = document.createElement('button')
    button.className = 'gbe-button'
    button.type = 'button'
    button.appendChild(document.createTextNode(text))
    button.addEventListener('click', () => {
      if (host.getAttribute('aria-busy') !== 'true') void move(target)
    })
    controls.appendChild(button)
  }
  if (index > 0) addButton('Предыдущая глава', index - 1)
  controls.appendChild(progress)
  if (!paged && index + 1 < count) addButton('Следующая глава', index + 1)
  host.replaceChildren(body, controls)
  return body
}
