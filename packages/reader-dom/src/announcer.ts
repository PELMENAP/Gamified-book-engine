export type AnnounceLockState = 'locked' | 'opened' | 'error'
export type AnnounceAudioKind = 'ambience' | 'mood' | 'pulse'

export interface LiveAnnouncerOptions {
  doc?: Document
}

export interface LiveAnnouncer {
  element: HTMLElement
  announceCardChange(summary: string): void
  announceLockState(state: AnnounceLockState, label?: string): void
  announceInterrogation(label: string): void
  announceTextMutation(label?: string): void
  announceAudioCue(kind: AnnounceAudioKind, label: string): void
  announceRaw(message: string): void
  dispose(): void
}

const AUDIO_LABELS: Record<AnnounceAudioKind, string> = {
  ambience: 'Фоновый звук',
  mood: 'Музыкальная тема',
  pulse: 'Ритм и пульс',
}

export function createLiveAnnouncer(container: HTMLElement, options: LiveAnnouncerOptions = {}): LiveAnnouncer {
  const doc = options.doc ?? document
  const region = doc.createElement('div')
  region.className = 'gbe-sr-only'
  region.setAttribute('role', 'status')
  region.setAttribute('aria-live', 'polite')
  region.setAttribute('aria-atomic', 'true')
  container.appendChild(region)

  let lastText = ''
  let repeatToggle = false
  let disposed = false

  const announceRaw = (message: string): void => {
    if (disposed) return
    const trimmed = message.trim()
    if (trimmed.length === 0) return
    let payload = trimmed
    if (trimmed === lastText) {
      repeatToggle = !repeatToggle
      payload = repeatToggle ? `${trimmed}\u00A0` : trimmed
    } else {
      repeatToggle = false
      lastText = trimmed
    }
    region.replaceChildren(doc.createTextNode(payload))
  }

  const announceCardChange = (summary: string): void => {
    announceRaw(`Карты: ${summary}`)
  }

  const announceLockState = (state: AnnounceLockState, label?: string): void => {
    const suffix = label !== undefined && label.length > 0 ? `: ${label}` : ''
    if (state === 'opened') announceRaw(`Замок открыт${suffix}`)
    else if (state === 'error') announceRaw(`Ответ не подошёл${suffix}`)
    else announceRaw(`Замок закрыт${suffix}`)
  }

  const announceInterrogation = (label: string): void => {
    announceRaw(`Допрос: ${label}`)
  }

  const announceTextMutation = (label?: string): void => {
    if (label !== undefined && label.length > 0) announceRaw(`Текст изменился: ${label}`)
    else announceRaw('Текст изменился с прошлого визита.')
  }

  const announceAudioCue = (kind: AnnounceAudioKind, label: string): void => {
    announceRaw(`${AUDIO_LABELS[kind]}: ${label}`)
  }

  const dispose = (): void => {
    if (disposed) return
    disposed = true
    const parent = region.parentNode
    if (parent !== null) parent.removeChild(region)
  }

  return {
    element: region,
    announceCardChange,
    announceLockState,
    announceInterrogation,
    announceTextMutation,
    announceAudioCue,
    announceRaw,
    dispose,
  }
}
