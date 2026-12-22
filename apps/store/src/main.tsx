import '@gbe/pwa/styles.css'
import { render } from 'preact'
import type { StoreBook } from '@gbe/format'
import { createWebAudioSession, createWebHaptics } from '@gbe/platform'
import { mountReaderApp } from '@gbe/pwa/reader'
import { registerWebShell } from '@gbe/pwa/web-shell'
import { createDesk, loadCatalog, type Desk } from './desk.ts'
import { parseRoute, routeHref } from './route.ts'
import { PROBLEMS, StoreApp } from './store-app.tsx'
import './store.css'

declare global {
  interface ImportMeta {
    readonly env: { readonly PROD: boolean }
  }
}

type ShellStatus = ReturnType<typeof registerWebShell>

function showProblem(root: HTMLElement, text: string, reset: (() => void) | null): void {
  render(
    <section class="gbe-error">
      <h1 class="gbe-title">Лавка не открылась</h1>
      <p>{text}</p>
      <div class="gbe-toolbar">
        <a class="gbe-button gbe-button-primary gbs-action" href="/">Попробовать снова</a>
        {reset ? <button type="button" class="gbe-button gbe-button-quiet" onClick={reset}>Начать заново</button> : null}
      </div>
    </section>,
    root,
  )
}

async function read(root: HTMLElement, desk: Desk, book: StoreBook, onShellStatus: ShellStatus | null): Promise<void> {
  const session = await desk.startReading(book)
  if (session.problem !== null) {
    if (session.problem === 'missing') location.replace(routeHref({ view: 'book', slug: book.slug }))
    else showProblem(root, session.problem === 'offline'
      ? 'Не удалось получить доступ к книге. Проверьте подключение и попробуйте снова.' : PROBLEMS[session.problem], null)
    return
  }
  document.title = book.title
  await mountReaderApp(root, async () => ({
    ...(onShellStatus ? { onShellStatus } : {}),
    keys: session.keys, library: session.library, storage: session.storage,
    audioSession: createWebAudioSession(), haptics: createWebHaptics(),
    exit: { label: 'На полку', run: () => location.assign(routeHref({ view: 'shelf' })) },
    linkQuery: `?read=${book.slug}`,
    runtimeLabel: 'store-web',
  }))
}

async function start(root: HTMLElement): Promise<void> {
  const onShellStatus = import.meta.env.PROD ? registerWebShell() : null
  try {
    const catalog = await loadCatalog()
    const desk = createDesk(catalog)
    const route = parseRoute(location.search)
    const book = route.view === 'read' ? catalog.books.find(item => item.slug === route.slug) : undefined
    if (book !== undefined) return await read(root, desk, book, onShellStatus)
    const { account, problem } = await desk.open()
    if (account === null) {
      showProblem(root, PROBLEMS[problem ?? 'storage'], problem === 'damaged' ? () => void desk.reset().then(() => location.assign('/')) : null)
      return
    }
    render(<StoreApp catalog={catalog} desk={desk} initial={account} saves={await desk.reading()} />, root)
  } catch {
    showProblem(root, 'Не удалось загрузить каталог. Проверьте подключение.', null)
  }
}

const root = document.getElementById('app')
if (root !== null) void start(root)
