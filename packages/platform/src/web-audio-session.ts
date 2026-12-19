import type { AudioSessionHandler, AudioSessionPort } from './ports.ts'

export interface DocumentEventLike {
  visibilityState: string
  addEventListener(type: string, listener: EventListener): void
  removeEventListener(type: string, listener: EventListener): void
}

export interface WindowEventLike {
  addEventListener(type: string, listener: EventListener): void
  removeEventListener(type: string, listener: EventListener): void
}

export interface MediaDevicesEventLike {
  addEventListener(type: string, listener: EventListener): void
  removeEventListener(type: string, listener: EventListener): void
}

export interface WebAudioSessionOptions {
  doc?: DocumentEventLike | null
  win?: WindowEventLike | null
  mediaDevices?: MediaDevicesEventLike | null
}

function defaultDoc(): DocumentEventLike | null {
  return typeof document !== 'undefined' ? (document as unknown as DocumentEventLike) : null
}

function defaultWin(): WindowEventLike | null {
  return typeof window !== 'undefined' ? (window as unknown as WindowEventLike) : null
}

function defaultMediaDevices(): MediaDevicesEventLike | null {
  if (typeof navigator === 'undefined') return null
  const devices = navigator.mediaDevices
  if (devices === undefined || typeof devices.addEventListener !== 'function') return null
  return devices as unknown as MediaDevicesEventLike
}

export function createWebAudioSession(options: WebAudioSessionOptions = {}): AudioSessionPort {
  const doc = options.doc !== undefined ? options.doc : defaultDoc()
  const win = options.win !== undefined ? options.win : defaultWin()
  const mediaDevices = options.mediaDevices !== undefined ? options.mediaDevices : defaultMediaDevices()

  const interruptHandlers = new Set<AudioSessionHandler>()
  const resumeHandlers = new Set<AudioSessionHandler>()
  let disposed = false

  const emitInterrupt = (): void => {
    for (const handler of interruptHandlers) handler()
  }

  const emitResume = (): void => {
    for (const handler of resumeHandlers) handler()
  }

  const onVisibilityChange: EventListener = () => {
    if (doc === null) return
    if (doc.visibilityState === 'hidden') emitInterrupt()
    else if (doc.visibilityState === 'visible') emitResume()
  }

  const onPageHide: EventListener = () => {
    emitInterrupt()
  }

  const onDeviceChange: EventListener = () => {
    emitInterrupt()
  }

  doc?.addEventListener('visibilitychange', onVisibilityChange)
  win?.addEventListener('pagehide', onPageHide)
  mediaDevices?.addEventListener('devicechange', onDeviceChange)

  const onInterrupt = (handler: AudioSessionHandler): (() => void) => {
    interruptHandlers.add(handler)
    return () => {
      interruptHandlers.delete(handler)
    }
  }

  const onResume = (handler: AudioSessionHandler): (() => void) => {
    resumeHandlers.add(handler)
    return () => {
      resumeHandlers.delete(handler)
    }
  }

  const dispose = (): void => {
    if (disposed) return
    disposed = true
    doc?.removeEventListener('visibilitychange', onVisibilityChange)
    win?.removeEventListener('pagehide', onPageHide)
    mediaDevices?.removeEventListener('devicechange', onDeviceChange)
    interruptHandlers.clear()
    resumeHandlers.clear()
  }

  return { onInterrupt, onResume, dispose }
}
