import type { KeyPort, LicenseUnlockResult, StoreProvider } from '@gbe/platform'
import { createPurchaseAccess } from './license.ts'
import './purchases.css'

export interface StoreProduct {
  productId: string
  displayPrice: string
}

type DisposeReader = () => void | Promise<void>
type OpenReader<T> = (host: HTMLElement, key: T, signal: AbortSignal) => DisposeReader | Promise<DisposeReader>

export interface PurchaseOptions {
  bookId: string
  keyId: string
  productId: string
  provider: StoreProvider
  parts: readonly [string, string]
  previewParts: readonly [string, string]
  getProduct(productId: string): Promise<StoreProduct | null>
  openFull: OpenReader<KeyPort<CryptoKey>>
  openPreview?: OpenReader<CryptoKey>
}

function priceFor(product: StoreProduct | null, id: string): string | null {
  if (!product || product.productId !== id || typeof product.displayPrice !== 'string') return null
  const price = product.displayPrice.trim()
  if (price.length > 96 || !/\p{N}/u.test(price) || /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(price)) return null
  return price
}

function label(element: HTMLElement, text: string) {
  element.replaceChildren(document.createTextNode(text))
}

function control(title: string, press: () => void) {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'gbe-button'
  label(button, title)
  button.addEventListener('click', event => {
    if (event.isTrusted && !button.hidden && !button.disabled) press()
  })
  return button
}

async function release(dispose: DisposeReader | undefined) {
  try {
    await dispose?.()
  } catch {
    return
  }
}

export function mountPurchases(host: HTMLElement, options: PurchaseOptions) {
  const { bookId, keyId, productId, provider, parts, previewParts, getProduct, openFull, openPreview } = options
  if (typeof productId !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,255}$/.test(productId)) {
    throw new Error('invalid-store-product')
  }
  const { keys, license } = createPurchaseAccess(bookId, keyId, productId, provider, parts, previewParts)
  const panel = document.createElement('section')
  panel.className = 'gbe-purchases'
  panel.setAttribute('aria-label', 'Доступ к книге')
  const title = document.createElement('h1')
  label(title, 'Полная книга')
  const actions = document.createElement('div')
  const status = document.createElement('p')
  status.setAttribute('role', 'status')
  status.setAttribute('aria-live', 'polite')
  const reader = document.createElement('div')
  reader.tabIndex = -1
  const preview = control('Читать фрагмент', () => void run(showPreview))
  const buy = control('Купить книгу', () => void run(() => transact('buy')))
  const restore = control('Восстановить покупки', () => void run(() => transact('restore')))
  const retryPrice = control('Загрузить цену', () => void fetchPrice())
  const check = control('Уточнить статус покупки', () => void refresh())
  const reopen = control('Открыть книгу', () => void run(showFull))
  actions.append(preview, buy, restore, retryPrice, check, reopen)
  panel.append(title, actions, status)
  host.replaceChildren(panel, reader)

  let busy = false
  let disposed = false
  let loading = false
  let query = 0
  let price: string | null = null
  let pending = false
  let owned = false
  let active: 'preview' | 'full' | null = null
  let controller: AbortController | null = null
  let close: DisposeReader | undefined
  let refreshRequested = false

  function update() {
    if (disposed) return
    panel.hidden = active === 'full'
    preview.hidden = !openPreview || active === 'preview' || owned
    buy.hidden = owned || pending || !price
    restore.hidden = owned
    retryPrice.hidden = owned || pending || !!price
    check.hidden = !pending || owned
    reopen.hidden = !owned
    for (const button of [preview, buy, restore, check, reopen]) button.disabled = busy
    retryPrice.disabled = busy || loading
    actions.setAttribute('aria-busy', String(busy))
    label(retryPrice, loading ? 'Узнаём цену…' : 'Загрузить цену')
    if (price) label(buy, 'Купить книгу за ' + price)
  }

  async function fetchPrice() {
    if (disposed || loading || pending || owned) return
    const request = ++query
    loading = true
    price = null
    update()
    try {
      const product = await getProduct(productId)
      if (request === query) price = priceFor(product, productId)
    } catch {
      if (request === query) price = null
    } finally {
      if (!disposed && request === query) {
        loading = false
        if (!busy && !pending && !owned) label(status, price ? '' : 'Не удалось получить цену. Попробуйте ещё раз.')
        update()
      }
    }
  }

  async function closeReader() {
    controller?.abort()
    controller = null
    active = null
    const dispose = close
    close = undefined
    reader.replaceChildren()
    await release(dispose)
  }

  async function open<T>(kind: 'preview' | 'full', callback: OpenReader<T>, key: T) {
    if (active === kind || disposed) return
    await closeReader()
    if (disposed) return
    const view = document.createElement('div')
    const lifetime = new AbortController()
    controller = lifetime
    reader.appendChild(view)
    try {
      const cleanup = await callback(view, key, lifetime.signal)
      if (lifetime.signal.aborted) {
        await release(cleanup)
        return
      }
      close = cleanup
      active = kind
      label(status, '')
      update()
      reader.focus({ preventScroll: true })
    } catch {
      await closeReader()
      label(status, kind === 'full' ? 'Книга доступна. Попробуйте открыть её снова.' : 'Не удалось открыть фрагмент.')
    }
  }

  async function showPreview() {
    if (openPreview && !owned) await open('preview', openPreview, await license.loadPreviewKey())
  }

  async function showFull() {
    if (owned && await license.isUnlocked()) {
      await open('full', openFull, keys)
    } else {
      owned = false
      pending = true
      await closeReader()
      label(status, 'Доступ к книге не подтверждён. Восстановите покупки.')
    }
  }

  async function resultOf(result: LicenseUnlockResult) {
    if (disposed) return
    if (result.unlocked) {
      owned = true
      pending = false
      await showFull()
      return
    }
    if (result.error === 'unowned' || result.error === 'revoked' || (owned && !await license.isUnlocked())) {
      owned = false
      pending = false
      if (active === 'full') await closeReader()
      label(status, result.error === 'unowned' ? 'Магазин не нашёл покупку книги.' : 'Доступ к полной книге приостановлен.')
      if (!price) void fetchPrice()
      return
    }
    if (result.error === 'cancelled') {
      pending = false
      label(status, 'Действие отменено.')
    } else if (result.error === 'pending') {
      pending = true
      label(status, 'Магазин обрабатывает покупку. Позже уточните её статус.')
    } else if (result.error === 'storage-failed') {
      pending = true
      label(status, 'Не удалось сохранить доступ. Разблокируйте устройство и восстановите покупку.')
    } else {
      label(status, 'Магазин не подтвердил покупку. Проверьте подключение и уточните статус.')
    }
  }

  async function transact(action: 'buy' | 'restore' | 'refresh') {
    if (action === 'buy' && (!price || owned || pending)) return
    if (action === 'buy') pending = true
    label(status, action === 'buy' ? 'Ожидаем ответ магазина…' : 'Проверяем доступ…')
    const result = action === 'buy' ? await license.unlock()
      : action === 'restore' ? await license.restore() : await license.refresh()
    await resultOf(result)
  }

  async function run(operation: () => Promise<void>): Promise<void> {
    if (disposed || busy) return
    busy = true
    update()
    try {
      await operation()
    } catch {
      if (!disposed) label(status, 'Не удалось завершить действие. Попробуйте ещё раз.')
    } finally {
      busy = false
      update()
      if (refreshRequested && !disposed) {
        refreshRequested = false
        await refresh()
      }
    }
  }

  async function refresh(): Promise<void> {
    if (disposed) return
    if (busy) {
      refreshRequested = true
      return
    }
    await run(() => transact('refresh'))
  }

  const ready = run(async () => {
    label(status, 'Открываем книгу…')
    owned = await license.isUnlocked()
    if (disposed) return
    if (owned) await showFull()
    else {
      label(status, '')
      void fetchPrice()
    }
  })

  return {
    ready, refresh,
    async dispose() {
      if (disposed) return
      disposed = true
      query++
      panel.remove()
      reader.remove()
      await closeReader()
    },
  }
}
