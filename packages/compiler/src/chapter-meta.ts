import type { BookMeta, CompiledChapter, DeckSource, LawSource, PartSource } from '@gbe/format'

export function chapterMeta(
  chapter: CompiledChapter, book: BookMeta, parts: PartSource[], deck: DeckSource, laws: LawSource[],
) {
  const part = parts.find((item) => item.chapters.includes(chapter.chapterId))
  return {
    bookId: book.id,
    title: book.title[book.defaultLocale] ?? book.id,
    contentVersion: book.contentVersion,
    defaultLocale: book.defaultLocale,
    chapterId: chapter.chapterId,
    partId: part?.id ?? book.parts[0] ?? '01',
    deck,
    laws,
    blockOrder: chapter.blocks.map((block) => block.id),
  }
}
