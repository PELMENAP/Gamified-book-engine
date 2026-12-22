import { Capacitor } from '@capacitor/core'
import { Directory, Filesystem } from '@capacitor/filesystem'
import { createAudioDownloads, type AudioAsset, type AudioFiles } from '@gbe/platform'
import './downloads.css'

const directory = Directory.Data
const folder = 'gbe-audio'
const transferSize = 192 * 1024
const stringChunk = 8192

function base64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += stringChunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + stringChunk))
  }
  return btoa(binary)
}

function available() {
  return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('Filesystem')
}

function localPath(asset: AudioAsset, name: string) {
  if (name !== asset.sha256 + '.bin' || !/^[0-9a-f]{64}\.bin$/.test(name) || !available()) {
    throw new Error('Invalid audio storage')
  }
  return folder + '/' + name
}

function nativeFiles(asset: AudioAsset, lifetime: AbortSignal, readComplete?: () => void): AudioFiles {
  return {
    async read(name) {
      const path = localPath(asset, name)
      const entry = await Filesystem.stat({ directory, path }).catch(() => null)
      if (!entry || entry.type !== 'file' || entry.size !== asset.size) return null
      const bytes = new Uint8Array(entry.size)
      for (let offset = 0; offset < entry.size; offset += transferSize) {
        lifetime.throwIfAborted()
        const length = Math.min(transferSize, entry.size - offset)
        const { data } = await Filesystem.readFile({ directory, path, offset, length })
        if (typeof data !== 'string' || data.length > Math.ceil(length / 3) * 4) return null
        const chunk = atob(data)
        if (chunk.length !== length) return null
        for (let i = 0; i < length; i++) bytes[offset + i] = chunk.charCodeAt(i)
      }
      readComplete?.()
      return bytes
    },
    async writeAtomic(name, bytes, signal) {
      if (bytes.length !== asset.size) throw new Error('Invalid audio size')
      const to = localPath(asset, name)
      const from = to + '.pending'
      let started = false
      try {
        for (let offset = 0; offset < bytes.length; offset += transferSize) {
          lifetime.throwIfAborted()
          signal?.throwIfAborted()
          const data = base64(bytes.subarray(offset, offset + transferSize))
          if (offset === 0) {
            started = true
            await Filesystem.writeFile({ directory, path: from, data, recursive: true })
          } else await Filesystem.appendFile({ directory, path: from, data })
        }
        const entry = await Filesystem.stat({ directory, path: from })
        if (entry.type !== 'file' || entry.size !== bytes.length) throw new Error('Incomplete audio file')
        lifetime.throwIfAborted()
        signal?.throwIfAborted()
        await Filesystem.rename({ directory, from, toDirectory: directory, to })
      } catch (error) {
        if (started) await Filesystem.deleteFile({ directory, path: from }).catch(() => undefined)
        throw error
      }
    },
  }
}

function label(element: HTMLElement, value: string) {
  element.replaceChildren(document.createTextNode(value))
}

type FileState = 'loading' | 'missing' | 'present' | 'ready' | 'damaged' | 'leftover' | 'unavailable'
type ChangeListener = (asset: AudioAsset, available: boolean) => void

interface AudioRow {
  asset: AudioAsset
  state: FileState
  revision: number
  urls: Set<string>
  action: HTMLButtonElement
  status: HTMLElement
  confirm: HTMLElement
  name: string
}

const notices: Record<FileState, string> = {
  loading: 'Поиск на устройстве…',
  missing: 'Нет на устройстве.',
  present: 'Есть на устройстве. Файл будет проверен перед воспроизведением.',
  ready: 'Доступно без сети.',
  damaged: 'Файл не прошёл проверку. Удалите его и скачайте заново.',
  leftover: 'Осталась незавершённая загрузка. Удалите её перед повторной попыткой.',
  unavailable: 'Не удалось прочитать список файлов. Проверьте доступ к памяти устройства.',
}

async function inventory() {
  if (!available()) throw new Error('Storage unavailable')
  const root = await Filesystem.stat({ directory, path: folder }).catch(() => null)
  if (!root) await Filesystem.mkdir({ directory, path: folder, recursive: true })
  else if (root.type !== 'directory') throw new Error('Invalid audio directory')
  const { files } = await Filesystem.readdir({ directory, path: folder })
  return new Map(files.map(file => [file.name, file]))
}

type Inventory = Awaited<ReturnType<typeof inventory>>

function detect(row: AudioRow, files: Inventory): FileState {
  const name = row.asset.sha256 + '.bin'
  const entry = files.get(name)
  const pending = files.get(name + '.pending')
  if ((entry && entry.type !== 'file') || (pending && pending.type !== 'file')) return 'unavailable'
  if (!entry) return pending ? 'leftover' : 'missing'
  if (entry.size !== row.asset.size || row.state === 'damaged') return 'damaged'
  return 'present'
}

async function removeAudio(asset: AudioAsset) {
  const name = asset.sha256 + '.bin'
  const path = localPath(asset, name)
  const files = await inventory()
  const pending = files.get(name + '.pending')
  const entry = files.get(name)
  if ((entry && entry.type !== 'file') || (pending && pending.type !== 'file')) {
    throw new Error('Unexpected audio entry')
  }
  if (pending) await Filesystem.deleteFile({ directory, path: path + '.pending' })
  if (entry) await Filesystem.deleteFile({ directory, path })
}

function button(text: string, name: string) {
  const node = document.createElement('button')
  node.type = 'button'
  node.className = 'gbe-button'
  node.setAttribute('aria-label', text + ' — ' + name)
  label(node, text)
  return node
}

function describe(row: AudioRow, text: string) {
  label(row.action, text)
  row.action.setAttribute('aria-label', text + ' — ' + row.name)
}

function render(row: AudioRow, state: FileState, message = notices[state]) {
  row.state = state
  const text = state === 'missing' ? 'Скачать' : state === 'loading' || state === 'unavailable' ? 'Обновить' : 'Удалить'
  describe(row, text)
  label(row.status, message)
}

export function mountAudioDownloads(host: HTMLElement, assets: readonly AudioAsset[]) {
  const section = document.createElement('details')
  section.className = 'gbe-audio-downloads'
  const title = document.createElement('summary')
  label(title, 'Аудио для чтения без сети')
  const note = document.createElement('p')
  label(note, 'Аудио можно скачать отдельно. Вся книга доступна и без него.')
  const list = document.createElement('ul')
  section.append(title, note, list)
  const records = new Map<string, AudioRow>()
  const listeners = new Set<ChangeListener>()
  const number = new Intl.NumberFormat('ru-RU')
  const lifetime = new AbortController()
  const { signal } = lifetime
  let active: AudioRow | null = null
  let pending: AbortController | null = null
  let confirming: AudioRow | null = null
  let scanning = false

  function notify(row: AudioRow, ready: boolean) {
    for (const listener of listeners) {
      try {
        listener({ ...row.asset }, ready)
      } catch {
        continue
      }
    }
  }

  function enableActions() {
    for (const row of records.values()) {
      row.action.disabled = scanning || Boolean(active && (row !== active || !pending || pending.signal.aborted))
    }
  }

  async function refresh() {
    if (signal.aborted || scanning || active) return
    scanning = true
    enableActions()
    const files = await inventory().catch(() => null)
    if (signal.aborted) return
    for (const row of records.values()) render(row, files ? detect(row, files) : 'unavailable')
    scanning = false
    enableActions()
  }

  function closeConfirmation(focus: boolean) {
    if (!confirming) return
    const row = confirming
    confirming = null
    row.confirm.hidden = true
    row.action.hidden = false
    if (focus) row.action.focus()
  }

  async function change(row: AudioRow, remove: boolean) {
    if (active || scanning || signal.aborted) return
    closeConfirmation(false)
    active = row
    row.revision++
    pending = remove ? null : new AbortController()
    enableActions()
    if (!pending) {
      label(row.status, 'Удаление…')
      try {
        await removeAudio(row.asset)
        if (signal.aborted) return
        render(row, 'missing', 'Аудио удалено с устройства.')
        notify(row, false)
      } catch {
        if (signal.aborted) return
        render(row, 'unavailable', 'Не удалось удалить аудио. Обновите список файлов.')
      }
    } else {
      const transfer = pending
      describe(row, 'Отменить')
      label(row.status, 'Подготовка аудио…')
      const downloads = createAudioDownloads({
        files: nativeFiles(row.asset, transfer.signal),
        confirm(bytes) {
          if (signal.aborted || transfer.signal.aborted || bytes !== row.asset.size) return false
          label(row.status, 'Скачивание…')
          return true
        },
      })
      const result = await downloads.download(row.asset, transfer.signal).catch(() => 'unavailable')
      if (signal.aborted) return
      if (result === 'ready') {
        render(row, 'ready')
        notify(row, true)
      } else {
        const files = await inventory().catch(() => null)
        if (signal.aborted) return
        const state = files ? detect(row, files) : 'unavailable'
        if (state !== 'missing') render(row, state)
        else if (result === 'cancelled') render(row, state, 'Загрузка отменена.')
        else if (result === 'invalid') render(row, state, 'Загруженное аудио не прошло проверку.')
        else render(row, state, 'Не удалось сохранить аудио. Проверьте соединение и свободное место.')
      }
    }
    active = null
    pending = null
    enableActions()
    if (remove && section.open) row.action.focus({ preventScroll: true })
  }

  for (const source of assets) {
    const existing = records.get(source.sha256)
    if (existing) {
      if (source.size === existing.asset.size) existing.urls.add(source.url)
      continue
    }
    const asset = { ...source }
    const element = document.createElement('li')
    const description = document.createElement('span')
    const name = 'Аудио ' + (records.size + 1) + ' · ' + number.format(asset.size) + ' байт'
    label(description, name)
    const action = button('Обновить', name)
    const status = document.createElement('span')
    status.setAttribute('role', 'status')
    const confirm = document.createElement('div')
    confirm.className = 'gbe-audio-remove'
    confirm.setAttribute('role', 'group')
    confirm.setAttribute('aria-label', 'Удаление — ' + name)
    confirm.hidden = true
    const question = document.createElement('span')
    label(question, 'Удалить файл с устройства? Позже его можно скачать заново.')
    const cancel = button('Оставить', name)
    const remove = button('Удалить с устройства', name)
    confirm.append(question, cancel, remove)
    const row: AudioRow = {
      asset, state: 'loading', revision: 0, urls: new Set([asset.url]), action, status, confirm, name,
    }
    records.set(asset.sha256, row)
    element.append(description, action, status, confirm)
    list.appendChild(element)
    render(row, 'loading')
    action.addEventListener('click', () => {
      if (action.disabled || signal.aborted) return
      if (active === row && pending) {
        pending.abort()
        enableActions()
        label(status, 'Отмена…')
        return
      }
      closeConfirmation(false)
      if (row.state === 'loading' || row.state === 'unavailable') void refresh()
      else if (row.state === 'missing') void change(row, false)
      else {
        confirming = row
        action.hidden = true
        confirm.hidden = false
        cancel.focus()
      }
    }, { signal })
    cancel.addEventListener('click', () => closeConfirmation(true), { signal })
    remove.addEventListener('click', () => {
      if (confirming === row) void change(row, true)
    }, { signal })
    confirm.addEventListener('keydown', event => {
      if (event.key === 'Escape') closeConfirmation(true)
    }, { signal })
  }
  section.addEventListener('toggle', () => {
    closeConfirmation(false)
    if (section.open) void refresh()
  }, { signal })
  if (records.size) host.appendChild(section)

  return {
    onChange(listener: ChangeListener) {
      if (!signal.aborted) listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    async read(asset: AudioAsset): Promise<Uint8Array | null> {
      const row = records.get(asset.sha256)
      if (signal.aborted || !row || row === active || row.asset.size !== asset.size || !row.urls.has(asset.url)) return null
      const revision = row.revision
      let complete = false
      const files = nativeFiles(row.asset, signal, () => { complete = true })
      const source = createAudioDownloads({ files, confirm: () => false })
      const bytes = await source.read(row.asset)
      if (signal.aborted || row.revision !== revision) return null
      if (bytes) render(row, 'ready')
      else if (complete) render(row, 'damaged')
      else if (section.open) {
        const entries = await inventory().catch(() => null)
        if (signal.aborted || row.revision !== revision) return null
        const state = entries ? detect(row, entries) : 'unavailable'
        if (state === 'present') render(row, 'unavailable', 'Не удалось прочитать аудио. Обновите список файлов.')
        else render(row, state)
      }
      return bytes
    },
    dispose() {
      lifetime.abort()
      pending?.abort()
      pending = null
      listeners.clear()
      records.clear()
      section.remove()
    },
  }
}
