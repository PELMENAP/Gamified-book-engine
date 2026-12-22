import type { StoreBook } from '@gbe/format'
import { Ornament } from '@gbe/shell'

export function Cover({ book, owned = false, size = 'medium' }: {
  book: StoreBook
  owned?: boolean
  size?: 'small' | 'medium' | 'large'
}) {
  return (
    <span class={`gbs-cover is-${book.cloth} is-${book.binding} is-${size}`} aria-hidden="true">
      <span class="gbs-pages" />
      {owned ? <span class="gbs-cover-ribbon" /> : null}
      <span class="gbs-board">
        <Ornament seed={book.bookId} className="gbs-stamp" />
        <span class="gbs-cover-title">{book.title}</span>
        {book.author ? <span class="gbs-cover-author">{book.author}</span> : null}
      </span>
    </span>
  )
}
