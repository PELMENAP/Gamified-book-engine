import {
  createIndexedDbKeyPort,
  createWebCodeLicense,
  createWebLibrary,
  type LicensePort,
  type WebLibrary,
  type WebTrust,
} from '@gbe/platform'
import './activation.css'

declare const __GBE_WEB_TRUST__: WebTrust

function requestCode(root: HTMLElement, license: LicensePort): Promise<void> {
  const form = document.createElement('form')
  form.className = 'gbe-card'
  form.autocomplete = 'off'
  const title = document.createElement('h1')
  title.className = 'gbe-title'
  title.appendChild(document.createTextNode('Активация книги'))
  const hint = document.createElement('p')
  hint.className = 'gbe-note'
  hint.id = 'gbe-code-hint'
  hint.appendChild(document.createTextNode('Подключитесь к интернету и введите код, полученный при покупке. Оставьте страницу открытой, пока книга загружается.'))
  const label = document.createElement('label')
  label.htmlFor = 'gbe-code'
  label.className = 'gbe-label'
  label.appendChild(document.createTextNode('Код активации'))
  const input = document.createElement('input')
  input.id = label.htmlFor
  input.className = 'gbe-code-input'
  input.autocomplete = 'off'
  input.spellcheck = false
  input.autocapitalize = 'characters'
  input.setAttribute('aria-describedby', hint.id)
  const status = document.createElement('div')
  status.className = 'gbe-live'
  status.setAttribute('role', 'status')
  status.setAttribute('aria-live', 'polite')
  const submit = document.createElement('button')
  submit.type = 'submit'
  submit.className = 'gbe-button gbe-activate'
  submit.appendChild(document.createTextNode('Активировать'))
  form.append(title, hint, label, input, status, submit)
  root.replaceChildren(form)

  return new Promise((resolve) => {
    form.addEventListener('submit', async (event) => {
      event.preventDefault()
      if (submit.disabled) return
      submit.disabled = true
      input.disabled = true
      input.removeAttribute('aria-invalid')
      status.replaceChildren(document.createTextNode('Проверяем код…'))
      const pending = license.unlock(input.value)
      input.value = ''
      const result = await pending.catch(() => ({ unlocked: false, error: 'unavailable' }))
      if (result.unlocked) {
        status.replaceChildren(document.createTextNode('Открываем книгу…'))
        resolve()
        return
      }
      const invalid = result.error === 'invalid-code'
      const message = invalid
        ? 'Проверьте длину кода и символы.'
        : result.error === 'storage-failed'
          ? 'Разрешите этому сайту хранить данные и попробуйте снова.'
          : 'Не удалось активировать книгу. Проверьте код и подключение к интернету.'
      status.replaceChildren(document.createTextNode(message))
      submit.disabled = false
      input.disabled = false
      if (invalid) input.setAttribute('aria-invalid', 'true')
      input.focus()
    })
  })
}

function showOpening(root: HTMLElement) {
  const doc = root.ownerDocument
  const panel = doc.createElement('section')
  panel.className = 'gbe-card'
  const title = doc.createElement('h1')
  title.className = 'gbe-title'
  title.appendChild(doc.createTextNode('Открываем книгу'))
  const status = doc.createElement('p')
  status.className = 'gbe-live'
  status.setAttribute('role', 'status')
  status.setAttribute('aria-atomic', 'true')
  const notice = doc.createTextNode('Проверяем издание…')
  status.appendChild(notice)
  const meter = doc.createElement('progress')
  meter.className = 'gbe-install-progress'
  meter.setAttribute('aria-label', 'Проверка пакетов книги')
  const caption = doc.createElement('p')
  caption.className = 'gbe-note'
  caption.setAttribute('aria-hidden', 'true')
  const count = doc.createTextNode('')
  caption.appendChild(count)
  panel.append(title, status, meter, caption)
  root.replaceChildren(panel)
  let step = -1
  return (verified: number, total: number) => {
    if (panel.parentNode !== root) return
    meter.max = total
    meter.value = verified
    const text = 'Проверено пакетов — ' + verified + ' из ' + total
    meter.setAttribute('aria-valuetext', text)
    count.data = text
    const next = Math.floor(verified * 4 / total)
    if (step === next) return
    step = next
    notice.data = step === 4 ? 'Открываем главу…'
      : step === 0 ? 'Загружаем и проверяем книгу…'
      : 'Проверено не менее ' + step * 25 + ' % пакетов.'
  }
}

export async function activateWebLibrary(root: HTMLElement) {
  const trust = __GBE_WEB_TRUST__
  const keys = createIndexedDbKeyPort({ bookId: trust.bookId, edition: 'full' })
  const license = createWebCodeLicense({ bookId: trust.bookId, keys })
  if (!await license.isUnlocked()) await requestCode(root, license)
  let update: ReturnType<typeof showOpening> | undefined = showOpening(root)
  const source = createWebLibrary({
    trust, keys,
    onInstallProgress(verified, total) {
      update?.(verified, total)
    },
  })
  const library: WebLibrary = {
    async openChapter(index) {
      try {
        return await source.openChapter(index)
      } finally {
        update = undefined
      }
    },
  }
  return { library, keys }
}
