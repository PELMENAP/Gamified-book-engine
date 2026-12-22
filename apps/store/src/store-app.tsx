import type { ComponentChildren } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { accountBalance } from '@gbe/core'
import type { SaveFile, StoreAccount, StoreBook, StoreCatalog } from '@gbe/format'
import type { Desk, DeskOutcome, DeskProblem } from './desk.ts'
import { money } from './format.ts'
import { Link, NAVIGATE } from './link.tsx'
import { parseRoute } from './route.ts'
import { BookPage, Profile, Shelf, Showcase, type Actions } from './views.tsx'

export const PROBLEMS: Record<DeskProblem, string> = {
  empty: 'Покупать нечего.',
  owned: 'Эта книга уже на вашей полке.',
  funds: 'На счёте не хватает денег.',
  limit: 'Счёт заполнен до предела.',
  missing: 'Этой книги нет на вашей полке.',
  opened: 'Книгу уже открывали, вернуть её нельзя.',
  'ledger-full': 'Журнал счёта заполнен. Начните заново в профиле.',
  offline: 'Не удалось получить книгу. Деньги не списаны. Проверьте подключение и попробуйте снова.',
  storage: 'Браузер не сохранил изменения. Разрешите сайту хранить данные и попробуйте снова.',
  damaged: 'Запись счёта повреждена. Начните заново в профиле.',
}

interface Question {
  title: string
  text: ComponentChildren
  confirm: string
  run: () => void
}

function Confirm({ question, close }: { question: Question; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => dialog.current?.showModal(), [])
  return (
    <dialog ref={dialog} class="gbe-card gbe-dialog" aria-labelledby="gbs-question" onClose={close}>
      <h2 id="gbs-question" class="gbe-title">{question.title}</h2>
      {question.text}
      <div class="gbe-toolbar">
        <button
          type="button" class="gbe-button gbe-button-primary"
          onClick={() => {
            dialog.current?.close()
            question.run()
          }}
        >
          {question.confirm}
        </button>
        <button type="button" class="gbe-button gbe-button-quiet" onClick={() => dialog.current?.close()}>Отмена</button>
      </div>
    </dialog>
  )
}

export function StoreApp({ catalog, desk, initial, saves }: {
  catalog: StoreCatalog
  desk: Desk
  initial: StoreAccount
  saves: ReadonlyMap<string, SaveFile>
}) {
  const [account, setAccount] = useState(initial)
  const [route, setRoute] = useState(() => parseRoute(location.search))
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [question, setQuestion] = useState<Question | null>(null)
  const page = useRef<HTMLDivElement>(null)
  const moved = useRef(false)

  useEffect(() => {
    const update = () => {
      moved.current = true
      setNotice('')
      setRoute(parseRoute(location.search))
    }
    window.addEventListener('popstate', update)
    window.addEventListener(NAVIGATE, update)
    return () => {
      window.removeEventListener('popstate', update)
      window.removeEventListener(NAVIGATE, update)
    }
  }, [])

  const heading = route.view === 'shelf' ? 'Моя полка' : route.view === 'profile' ? 'Профиль'
    : 'slug' in route ? catalog.books.find(book => book.slug === route.slug)?.title ?? catalog.name : 'Витрина'
  useEffect(() => {
    document.title = `${heading} · ${catalog.name}`
    if (!moved.current) return
    window.scrollTo(0, 0)
    page.current?.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true })
  }, [heading])

  const settle = async (work: Promise<DeskOutcome>, done: string) => {
    setBusy(true)
    setNotice('')
    const outcome = await work
    if (outcome.account !== null) setAccount(outcome.account)
    setNotice(outcome.problem === null ? done : PROBLEMS[outcome.problem])
    setBusy(false)
  }

  const actions: Actions = {
    askToBuy(title, books, prices) {
      const total = prices.reduce((sum, price) => sum + price, 0)
      const left = accountBalance(account) - total
      if (left < 0) {
        setNotice(`Не хватает ${money(-left, catalog.currency)}. Счёт можно пополнить в профиле.`)
        return
      }
      setQuestion({
        title, confirm: `Купить за ${money(total, catalog.currency)}`,
        text: (
          <>
            {books.length > 1 ? <p>{books.map(book => `«${book.title}»`).join(', ')}</p> : null}
            <p class="gbe-note">После покупки на счёте останется {money(left, catalog.currency)}. Деньги тестовые.</p>
          </>
        ),
        run: () => void settle(
          desk.buy(books.map((book, index) => ({ bookId: book.bookId, price: prices[index] ?? book.price }))),
          books.length > 1 ? 'Книги на вашей полке.' : 'Книга на вашей полке.',
        ),
      })
    },
    giveBack: (book: StoreBook) => void settle(desk.giveBack(book), 'Книга возвращена, деньги снова на счёте.'),
    topUp: () => void settle(desk.topUp(), `Счёт пополнен на ${money(catalog.topUp, catalog.currency)}.`),
    rename: name => void settle(desk.rename(name), 'Имя сохранено.'),
    nextPlate: () => void settle(desk.nextPlate(), 'Рисунок изменён.'),
    askToReset: () => setQuestion({
      title: 'Начать заново?', confirm: 'Очистить полку',
      text: <p>Купленные книги исчезнут с полки, а счёт вернётся к {money(catalog.opening, catalog.currency)}.</p>,
      run: () => void settle(desk.reset(), 'Полка пуста, счёт начат заново.'),
    }),
  }
  const props = { catalog, account, saves, actions, busy }
  const book = 'slug' in route ? catalog.books.find(item => item.slug === route.slug) : undefined

  return (
    <div class="gbs">
      <header class="gbs-bar">
        <Link to={{ view: 'showcase' }} className="gbs-name-plate">{catalog.name}</Link>
        <nav aria-label="Разделы лавки">
          <Link to={{ view: 'showcase' }} className="gbs-tab" current={route.view === 'showcase'}>Витрина</Link>
          <Link to={{ view: 'shelf' }} className="gbs-tab" current={route.view === 'shelf'}>Полка</Link>
          <Link to={{ view: 'profile' }} className="gbs-tab" current={route.view === 'profile'}>Профиль</Link>
        </nav>
        <p class="gbs-purse"><span class="gbe-sr-only">На счёте </span>{money(accountBalance(account), catalog.currency)} <span>тестовых</span></p>
      </header>
      <p class="gbs-notice" role="status" aria-live="polite">{notice}</p>
      <div ref={page} key={`${route.view}/${book?.slug ?? ''}`} class="gbs-page">
        {route.view === 'shelf' ? <Shelf {...props} />
          : route.view === 'profile' ? <Profile {...props} />
          : book !== undefined ? <BookPage {...props} book={book} />
          : <Showcase {...props} />}
      </div>
      {question ? <Confirm question={question} close={() => setQuestion(null)} /> : null}
    </div>
  )
}
