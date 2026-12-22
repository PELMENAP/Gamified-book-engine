import { Capacitor } from '@capacitor/core'
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem'
import { migrateSave } from '@gbe/core'
import type { SaveFile } from '@gbe/format'
import { DEFAULT_SAVE_IMPORT_MAX_BYTES, importSaveJson, type StoragePort } from '@gbe/platform'

const directory = Directory.Data
const encoding = Encoding.UTF8
const root = 'gbe-saves'
const encoder = new TextEncoder()
const generationLength = 16
let serial = Promise.resolve()
let initialized = false

function available(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('Filesystem')
}

function enqueue<T>(operation: () => Promise<T>): Promise<T> {
  const task = serial.then(operation)
  serial = task.then(() => undefined, () => undefined)
  return task
}

async function prefixFor(bookId: string): Promise<string> {
  if (!available() || !bookId || bookId.length > 1024) throw new Error('Storage unavailable')
  if (!initialized) {
    try {
      await Filesystem.mkdir({ directory, path: root })
    } catch {
      const entry = await Filesystem.stat({ directory, path: root })
      if (entry.type !== 'directory') throw new Error('Invalid save directory')
    }
    initialized = true
  }
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(bookId))
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('') + '-'
}

async function openSlot(bookId: string) {
  const prefix = await prefixFor(bookId)
  const pending = prefix + 'pending'
  const { files } = await Filesystem.readdir({ directory, path: root })
  const names: string[] = []
  for (const file of files) {
    if (!file.name.startsWith(prefix)) continue
    if (file.type !== 'file') throw new Error('Invalid save entry')
    if (file.name === pending) {
      await Filesystem.deleteFile({ directory, path: root + '/' + pending })
    } else if (/^[0-9]{16}\.json$/.test(file.name.slice(prefix.length))) {
      names.push(file.name)
    }
  }
  names.sort()
  const latest = names.at(-1)
  const sequence = latest ? Number(latest.slice(prefix.length, prefix.length + generationLength)) : 0
  if (!Number.isSafeInteger(sequence + 1)) throw new Error('Invalid save generation')
  const next = prefix + String(sequence + 1).padStart(generationLength, '0') + '.json'
  return { names, latest, pending, next }
}

type Slot = Awaited<ReturnType<typeof openSlot>>

async function discard(names: string[]): Promise<void> {
  for (const name of names) await Filesystem.deleteFile({ directory, path: root + '/' + name })
}

async function read(slot: Slot, bookId: string, defaultLocale: string): Promise<SaveFile | null> {
  if (!slot.latest) return null
  const path = root + '/' + slot.latest
  const { size, type } = await Filesystem.stat({ directory, path })
  if (type !== 'file' || size < 1 || size > DEFAULT_SAVE_IMPORT_MAX_BYTES) throw new Error('Invalid save size')
  const { data } = await Filesystem.readFile({ directory, path, encoding })
  if (typeof data !== 'string') throw new Error('Invalid save encoding')
  const result = importSaveJson<SaveFile>(data, {
    validate(raw) {
      const { save, errors } = migrateSave(raw, { expectedBookId: bookId, defaultLocale })
      return { save, errors: errors.map(error => error.code) }
    },
  })
  if (!result.save || result.errors.length) throw new Error('Invalid save')
  return result.save
}

async function commit(slot: Slot, data: string): Promise<void> {
  const length = encoder.encode(data).byteLength
  if (length > DEFAULT_SAVE_IMPORT_MAX_BYTES) throw new Error('Save exceeds size limit')
  const from = root + '/' + slot.pending
  const to = root + '/' + slot.next
  try {
    await Filesystem.writeFile({ directory, path: from, data, encoding })
    const info = await Filesystem.stat({ directory, path: from })
    if (info.type !== 'file' || info.size !== length) throw new Error('Incomplete save')
    await Filesystem.rename({ directory, from, toDirectory: directory, to })
  } catch (error) {
    await Filesystem.deleteFile({ directory, path: from }).catch(() => undefined)
    throw error
  }
  await discard(slot.names)
}

export function createMobileStorage(defaultLocale = 'ru'): StoragePort {
  return {
    loadSave(bookId) {
      return enqueue(async () => {
        const slot = await openSlot(bookId)
        const save = await read(slot, bookId, defaultLocale)
        await discard(slot.names.slice(0, -1))
        return save
      })
    },
    async writeSave(save) {
      const { bookId } = save
      const data = JSON.stringify(save)
      return enqueue(async () => commit(await openSlot(bookId), data))
    },
    deleteSave(bookId) {
      return enqueue(async () => discard((await openSlot(bookId)).names))
    },
    deleteLog(bookId) {
      return enqueue(async () => {
        const slot = await openSlot(bookId)
        const save = await read(slot, bookId, defaultLocale)
        if (save) await commit(slot, JSON.stringify({ ...save, chapters: [], highlights: [], lastOpenedAt: 0 }))
      })
    },
    async requestPersistence() {
      const supported = available()
      return { persisted: supported, supported }
    },
  }
}
