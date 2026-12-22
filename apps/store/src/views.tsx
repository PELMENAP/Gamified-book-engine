import { useState } from 'preact/hooks'
import { accountBalance, ownedBook, seriesOffers } from '@gbe/core'
import {
  MAX_READER_NAME, type LedgerEntry, type SaveFile, type StoreAccount, type StoreBook, type StoreCatalog, type StoreSeries,
} from '@gbe/format'
import { Ornament } from '@gbe/shell'
import { Cover } from './cover.tsx'
import { BOOKS, CARDS, CHAPTERS, count, day, money, PARTS, signedMoney } from './format.ts'
import { Link } from './link.tsx'
import { routeHref } from './route.ts'

const RECENT_ENTRIES = 8
const LEDGER_NAMES: Record<LedgerEntry['kind'], string> = {
  opening: 'Начальный счёт', topup: 'Пополнение', purchase: 'Покупка', return: 'Возврат',
}

export interface Actions {
  askToBuy: (title: string, books: readonly StoreBook[], prices: readonly number[]) => void
  giveBack: (book: StoreBook) => void
  topUp: () => void
  rename: (name: string) => void
  nextPlate: () => void
  askToReset: () => void
}

export interface ViewProps {
  catalog: StoreCatalog
  account: StoreAccount
  saves: ReadonlyMap<string, SaveFile>
  actions: Actions
  busy: boolean
}

function ReadLink({ book, saves }: { book: StoreBook; saves: ViewProps['saves'] }) {
  return (
    <a class="gbe-button gbe-button-primary gbs-action" href={routeHref({ view: 'read', slug: book.slug })}>
      {saves.has(book.bookId) ? 'Продолжить' : 'Читать'}
    </a>
  )
}

function volume(book: StoreBook): string {
  return [count(book.parts, PARTS), count(book.chapters, CHAPTERS), count(book.cards, CARDS)].join(', ')
}

function BookCard({ book, catalog, account }: { book: StoreBook; catalog: StoreCatalog; account: StoreAccount }) {
  const owned = ownedBook(account, book.bookId) !== null
  return (
    <li class="gbs-item">
      <Link to={{ view: 'book', slug: book.slug }} className="gbs-item-link">
        <Cover book={book} owned={owned} />
        <span class="gbs-item-title">{book.title}</span>
        <span class="gbs-item-note">{book.subtitle}</span>
        <span class="gbs-price">{owned ? 'На вашей полке' : money(book.price, catalog.currency)}</span>
      </Link>
    </li>
  )
}

function SeriesBlock({ series, catalog, account, actions, busy }: { series: StoreSeries } & Omit<ViewProps, 'saves'>) {
  const books = catalog.books.filter(book => series.books.includes(book.slug))
  const offers = seriesOffers(series, catalog.books, account)
  const missing = books.filter(book => offers.some(offer => offer.bookId === book.bookId))
  const total = offers.reduce((sum, offer) => sum + offer.price, 0)
  const full = missing.reduce((sum, book) => sum + book.price, 0)
  return (
    <section class="gbs-series" aria-labelledby={`series-${series.id}`}>
      <div class="gbs-series-text">
        <h2 id={`series-${series.id}`} class="gbe-title">{series.title}</h2>
        <p class="gbe-note">{series.note}</p>
        <p class="gbs-series-count">Собрано {books.length - missing.length} из {books.length}</p>
        {missing.length ? (
          <div class="gbs-buy">
            <button
              type="button" class="gbe-button" disabled={busy}
              onClick={() => actions.askToBuy(series.title, missing, missing.map(book =>
                offers.find(offer => offer.bookId === book.bookId)?.price ?? book.price))}
            >
              {missing.length === books.length ? 'Купить серию' : 'Добрать серию'} за {money(total, catalog.currency)}
            </button>
            {full > total ? <span class="gbe-note">Вместо {money(full, catalog.currency)}</span> : null}
          </div>
        ) : <p>Серия собрана</p>}
      </div>
      <ul class="gbs-series-books">
        {books.map(book => {
          const owned = !missing.includes(book)
          return (
            <li key={book.slug} class={owned ? 'gbs-slot is-filled' : 'gbs-slot'}>
              <Link to={{ view: 'book', slug: book.slug }} className="gbs-item-link">
                {owned ? <Cover book={book} owned size="small" /> : <span class="gbs-gap" aria-hidden="true" />}
                <span class="gbs-item-note">{book.title}{owned ? null : <span class="gbe-sr-only">, ещё не куплена</span>}</span>
              </Link>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

export function Showcase({ catalog, account, saves, actions, busy }: ViewProps) {
  const [first, ...rest] = catalog.books
  if (first === undefined) return null
  return (
    <>
      <section class="gbs-lead">
        <Link to={{ view: 'book', slug: first.slug }} className="gbs-lead-cover" label={`Открыть страницу книги «${first.title}»`}>
          <Cover book={first} owned={ownedBook(account, first.bookId) !== null} size="large" />
        </Link>
        <div class="gbs-lead-text">
          <h1 class="gbs-display" tabIndex={-1}>{first.title}</h1>
          <p class="gbs-annotation">{first.annotation}</p>
          <div class="gbs-buy">
            {ownedBook(account, first.bookId) !== null ? <ReadLink book={first} saves={saves} /> : (
              <button
                type="button" class="gbe-button gbe-button-primary" disabled={busy}
                onClick={() => actions.askToBuy(first.title, [first], [first.price])}
              >
                Купить за {money(first.price, catalog.currency)}
              </button>
            )}
            <Link to={{ view: 'book', slug: first.slug }} className="gbe-button gbe-button-quiet gbs-action">О книге</Link>
          </div>
        </div>
      </section>
      {rest.length ? (
        <section aria-labelledby="gbs-more">
          <h2 id="gbs-more" class="gbe-title">Ещё в лавке</h2>
          <ul class="gbs-grid">
            {rest.map(book => <BookCard key={book.slug} book={book} catalog={catalog} account={account} />)}
          </ul>
        </section>
      ) : null}
      {catalog.series.map(series => (
        <SeriesBlock key={series.id} series={series} catalog={catalog} account={account} actions={actions} busy={busy} />
      ))}
    </>
  )
}

export function BookPage({ book, catalog, account, saves, actions, busy }: ViewProps & { book: StoreBook }) {
  const owned = ownedBook(account, book.bookId)
  const lack = book.price - accountBalance(account)
  return (
    <article class="gbs-book">
      <Cover book={book} owned={owned !== null} size="large" />
      <div class="gbs-lead-text">
        <h1 class="gbs-display" tabIndex={-1}>{book.title}</h1>
        <p class="gbe-lead">{book.subtitle}</p>
        <p class="gbs-annotation">{book.annotation}</p>
        <p class="gbe-note">{volume(book)}</p>
        {owned ? (
          <>
            <div class="gbs-buy">
              <ReadLink book={book} saves={saves} />
              {owned.openedAt === null ? (
                <button type="button" class="gbe-button gbe-button-quiet" disabled={busy} onClick={() => actions.giveBack(book)}>
                  Вернуть книгу
                </button>
              ) : null}
            </div>
            <p class="gbe-note">
              {owned.openedAt === null
                ? `Пока книга не открыта, её можно вернуть за ${money(owned.paid, catalog.currency)}.`
                : `На полке с ${day(owned.boughtAt)}.`}
            </p>
          </>
        ) : lack > 0 ? (
          <>
            <div class="gbs-buy">
              <button type="button" class="gbe-button gbe-button-primary" disabled={busy} onClick={actions.topUp}>
                Пополнить на {money(catalog.topUp, catalog.currency)}
              </button>
              <span class="gbs-price">{money(book.price, catalog.currency)}</span>
            </div>
            <p class="gbe-note">Не хватает {money(lack, catalog.currency)}.</p>
          </>
        ) : (
          <>
            <div class="gbs-buy">
              <button
                type="button" class="gbe-button gbe-button-primary" disabled={busy}
                onClick={() => actions.askToBuy(book.title, [book], [book.price])}
              >
                Купить за {money(book.price, catalog.currency)}
              </button>
            </div>
            <p class="gbe-note">Книгу можно вернуть, пока вы её не открыли.</p>
          </>
        )}
      </div>
    </article>
  )
}

export function Shelf(props: ViewProps) {
  const { catalog, account, saves } = props
  const books = catalog.books.filter(book => ownedBook(account, book.bookId) !== null)
  return (
    <>
      <header class="gbs-head">
        <h1 class="gbs-display" tabIndex={-1}>Моя полка</h1>
        <p class="gbe-lead">{books.length ? count(books.length, BOOKS) : 'Здесь появятся купленные книги.'}</p>
      </header>
      {books.length ? (
        <ul class="gbs-shelf">
          {books.map(book => {
            const save = saves.get(book.bookId)
            return (
              <li key={book.slug} class="gbs-shelf-item">
                <Link to={{ view: 'book', slug: book.slug }} className="gbs-item-link">
                  <Cover book={book} owned />
                  <span class="gbs-item-title">{book.title}</span>
                </Link>
                <span class="gbs-item-note">{save ? `Открывали ${day(save.lastOpenedAt)}` : 'Ещё не открывали'}</span>
                <ReadLink book={book} saves={saves} />
              </li>
            )
          })}
        </ul>
      ) : <p><Link to={{ view: 'showcase' }} className="gbe-button gbe-button-primary gbs-action">Выбрать книгу</Link></p>}
      {catalog.series.map(series => <SeriesBlock key={series.id} series={series} {...props} />)}
    </>
  )
}

function Wallet({ catalog, account, actions, busy }: Omit<ViewProps, 'saves'>) {
  const [all, setAll] = useState(false)
  const entries = account.ledger.toReversed()
  const balance = accountBalance(account)
  const titles = new Map(catalog.books.map(book => [book.bookId, book.title]))
  const limited = balance + catalog.topUp > catalog.limit
  return (
    <section class="gbs-wallet" aria-labelledby="gbs-wallet">
      <h2 id="gbs-wallet" class="gbe-title">Тестовые деньги</h2>
      <p class="gbs-balance">{money(balance, catalog.currency)}</p>
      <p class="gbe-note">Настоящих платежей здесь нет.</p>
      <button type="button" class="gbe-button" disabled={busy || limited} onClick={actions.topUp}>
        Пополнить на {money(catalog.topUp, catalog.currency)}
      </button>
      {limited ? <p class="gbe-note">На счёте может быть не больше {money(catalog.limit, catalog.currency)}.</p> : null}
      <table class="gbs-ledger">
        <caption class="gbe-sr-only">Движение по счёту, сначала новые записи</caption>
        <thead class="gbe-sr-only"><tr><th scope="col">Операция</th><th scope="col">Дата</th><th scope="col">Сумма</th></tr></thead>
        <tbody>
          {entries.slice(0, all ? entries.length : RECENT_ENTRIES).map((entry, index) => (
            <tr key={entries.length - index}>
              <td>{LEDGER_NAMES[entry.kind]}{entry.bookId === null ? '' : `: ${titles.get(entry.bookId) ?? 'книга не в продаже'}`}</td>
              <td>{day(entry.at)}</td>
              <td>{signedMoney(entry.amount, catalog.currency)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!all && entries.length > RECENT_ENTRIES ? (
        <button type="button" class="gbe-button gbe-button-quiet" onClick={() => setAll(true)}>Показать все записи</button>
      ) : null}
    </section>
  )
}

function Reading({ catalog, account, saves }: Pick<ViewProps, 'catalog' | 'account' | 'saves'>) {
  const books = catalog.books.filter(book => ownedBook(account, book.bookId) !== null && saves.has(book.bookId))
  return (
    <section aria-labelledby="gbs-reading">
      <h2 id="gbs-reading" class="gbe-title">Что вы читали</h2>
      {books.length ? (
        <ul class="gbs-reading">
          {books.map(book => {
            const save = saves.get(book.bookId)!
            const hands = Object.values(save.cardsByPart).filter(hand => hand.length).length
            return (
              <li key={book.slug}>
                <Cover book={book} owned size="small" />
                <div>
                  <h3 class="gbe-subtitle">{book.title}</h3>
                  <p class="gbe-note">
                    Открыто {count(Math.min(save.chapters.length, book.chapters), CHAPTERS)} из {book.chapters}.
                    {hands ? ` Карты выбраны для ${hands} из ${book.parts} частей.` : ''}
                    {save.runN > 1 ? ` Прочтение ${save.runN}.` : ''}
                    {save.highlights.length ? ` Выделений: ${save.highlights.length}.` : ''}
                  </p>
                </div>
              </li>
            )
          })}
        </ul>
      ) : <p class="gbe-note">Откройте книгу с полки, и здесь появится её след.</p>}
      <p class="gbe-note">Эти записи хранятся только на вашем устройстве.</p>
    </section>
  )
}

export function Profile(props: ViewProps) {
  const { account, actions, busy } = props
  const [name, setName] = useState(account.name)
  return (
    <div class="gbs-profile">
      <section class="gbs-owner">
        <div class="gbs-plate">
          <Ornament seed={`${account.name}/${account.plate}`} className="gbs-plate-stamp" />
          <p>Ex libris<br /><span>{account.name || 'читателя'}</span></p>
        </div>
        <div class="gbs-owner-text">
          <h1 class="gbs-display" tabIndex={-1}>{account.name || 'Профиль читателя'}</h1>
          <form
            class="gbs-name"
            onSubmit={(event: Event) => {
              event.preventDefault()
              actions.rename(name)
            }}
          >
            <label class="gbe-label" for="gbs-name">Имя на экслибрисе</label>
            <div class="gbs-name-row">
              <input
                id="gbs-name" class="gbe-select" value={name} maxLength={MAX_READER_NAME} autocomplete="off"
                onInput={(event: Event) => setName((event.currentTarget as HTMLInputElement).value)}
              />
              <button type="submit" class="gbe-button" disabled={busy || name.trim() === account.name}>Сохранить</button>
            </div>
          </form>
          <button type="button" class="gbe-button gbe-button-quiet" disabled={busy} onClick={actions.nextPlate}>Другой рисунок</button>
        </div>
      </section>
      <div class="gbs-columns">
        <Reading {...props} />
        <Wallet {...props} />
      </div>
      <section class="gbs-reset">
        <p class="gbe-note">Можно начать заново: полка опустеет, счёт вернётся к начальному. Место в книгах и выделения сохранятся.</p>
        <button type="button" class="gbe-button gbe-button-quiet" disabled={busy} onClick={actions.askToReset}>Начать заново</button>
      </section>
    </div>
  )
}
