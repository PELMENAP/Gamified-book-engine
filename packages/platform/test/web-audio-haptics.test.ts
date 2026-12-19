import { describe, expect, it, vi } from 'vitest'
import { createWebAudioSession, createWebHaptics } from '../src/index.ts'

class MiniTarget {
  private readonly map = new Map<string, Set<EventListener>>()
  visibilityState = 'visible'

  addEventListener(type: string, listener: EventListener): void {
    let set = this.map.get(type)
    if (set === undefined) {
      set = new Set()
      this.map.set(type, set)
    }
    set.add(listener)
  }

  removeEventListener(type: string, listener: EventListener): void {
    this.map.get(type)?.delete(listener)
  }

  emit(type: string): void {
    for (const listener of this.map.get(type) ?? []) listener({} as Event)
  }

  count(type: string): number {
    return this.map.get(type)?.size ?? 0
  }
}

describe('createWebHaptics', () => {
  it('pulses when supported and suppresses vibration under reduced motion or lack of support', async () => {
    const vibrate = vi.fn(() => true)
    const active = createWebHaptics({ vibrate, prefersReducedMotion: () => false })
    expect(active.isSupported()).toBe(true)
    await active.pulse(40)
    expect(vibrate).toHaveBeenCalledWith(40)

    const reduced = createWebHaptics({ vibrate, prefersReducedMotion: () => true })
    await reduced.pulse(40)
    expect(vibrate).toHaveBeenCalledTimes(1)

    const unsupported = createWebHaptics({ vibrate: null })
    expect(unsupported.isSupported()).toBe(false)
    await unsupported.pulse([10, 20])
    expect(vibrate).toHaveBeenCalledTimes(1)
  })
})

describe('createWebAudioSession', () => {
  it('dispatches interrupt/resume events and removes every listener on dispose', () => {
    const doc = new MiniTarget()
    const win = new MiniTarget()
    const media = new MiniTarget()

    const session = createWebAudioSession({ doc, win, mediaDevices: media })
    const onInterrupt = vi.fn()
    const onResume = vi.fn()
    session.onInterrupt(onInterrupt)
    session.onResume(onResume)

    doc.visibilityState = 'hidden'
    doc.emit('visibilitychange')
    expect(onInterrupt).toHaveBeenCalledTimes(1)

    doc.visibilityState = 'visible'
    doc.emit('visibilitychange')
    expect(onResume).toHaveBeenCalledTimes(1)

    win.emit('pagehide')
    expect(onInterrupt).toHaveBeenCalledTimes(2)

    media.emit('devicechange')
    expect(onInterrupt).toHaveBeenCalledTimes(3)

    session.dispose()
    expect(doc.count('visibilitychange')).toBe(0)
    expect(win.count('pagehide')).toBe(0)
    expect(media.count('devicechange')).toBe(0)
  })
})
