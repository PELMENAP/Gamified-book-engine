import type { CueKind } from '@gbe/format'
import {
  BUS_AMBIENCE,
  BUS_COUNT,
  BUS_MUSIC,
  BUS_PULSE,
  configureEnvelope,
  getEnvelopeGain,
  resetEnvelopes,
  stepEnvelopes,
} from './envelope-frame.ts'

export type AudioBusName = 'ambience' | 'music' | 'pulse'

export interface AudioParamLike {
  value: number
  cancelScheduledValues?(time: number): void
  setValueAtTime?(value: number, time: number): void
  linearRampToValueAtTime?(value: number, time: number): void
}

export interface GainNodeLike {
  gain: AudioParamLike
  connect(destination: unknown): void
  disconnect?(): void
}

export interface BufferSourceLike {
  buffer: unknown
  loop: boolean
  connect(destination: unknown): void
  disconnect?(): void
  start(when?: number): void
  stop(when?: number): void
}

export interface AudioContextLike {
  state: 'suspended' | 'running' | 'closed'
  currentTime: number
  destination: unknown
  createGain(): GainNodeLike
  createBufferSource(): BufferSourceLike
  decodeAudioData(data: ArrayBuffer): Promise<unknown>
  resume(): Promise<void>
  close(): Promise<void>
}

export interface AudioEngineOptions {
  createContext?: () => AudioContextLike
  fetchAudio?: (trackKey: string) => Promise<ArrayBuffer>
  onGainChange?: (bus: AudioBusName, gain: number) => void
  fadeMs?: number
  interruptFadeMs?: number
}

export interface AudioEngine {
  unlock(): Promise<boolean>
  isUnlocked(): boolean
  isInterrupted(): boolean
  applyCue(kind: CueKind, trackKey: string | null): Promise<void>
  setBusEnabled(bus: AudioBusName, enabled: boolean): void
  isBusEnabled(bus: AudioBusName): boolean
  getActiveTrack(bus: AudioBusName): string | null
  getGain(bus: AudioBusName): number
  getLoadedTrackCount(): number
  pauseForInterrupt(): void
  resumeFromInterrupt(): void
  step(dtMs: number): number
  dispose(): Promise<void>
}

const DEFAULT_FADE_MS = 800
const DEFAULT_INTERRUPT_FADE_MS = 120

const BUS_NAMES: readonly AudioBusName[] = ['ambience', 'music', 'pulse']

function busIndex(bus: AudioBusName): number {
  if (bus === 'ambience') return BUS_AMBIENCE
  if (bus === 'music') return BUS_MUSIC
  return BUS_PULSE
}

function cueToBus(kind: CueKind): AudioBusName {
  if (kind === 'ambience') return 'ambience'
  if (kind === 'mood') return 'music'
  return 'pulse'
}

function defaultCreateContext(): AudioContextLike {
  const Ctor = globalThis.AudioContext
  if (typeof Ctor !== 'function') {
    throw new Error('AudioContext is not available')
  }
  return new Ctor() as unknown as AudioContextLike
}

function rampNode(ctx: AudioContextLike | null, node: GainNodeLike | undefined, target: number, durationMs: number): void {
  if (node === undefined) return
  if (ctx !== null && typeof node.gain.cancelScheduledValues === 'function' && typeof node.gain.linearRampToValueAtTime === 'function') {
    const now = ctx.currentTime
    const current = node.gain.value
    node.gain.cancelScheduledValues(now)
    if (typeof node.gain.setValueAtTime === 'function') {
      node.gain.setValueAtTime(current, now)
    }
    node.gain.linearRampToValueAtTime(target, now + Math.max(0, durationMs) / 1000)
    return
  }
  node.gain.value = target
}

export function createAudioEngine(options: AudioEngineOptions = {}): AudioEngine {
  const createCtx = options.createContext ?? defaultCreateContext
  const fadeMs = options.fadeMs ?? DEFAULT_FADE_MS
  const interruptFadeMs = options.interruptFadeMs ?? DEFAULT_INTERRUPT_FADE_MS

  let ctx: AudioContextLike | null = null
  let unlocked = false
  let interrupted = false
  let disposed = false

  const enabled: boolean[] = [false, false, false]
  const activeTracks: (string | null)[] = [null, null, null]
  const gainNodes: (GainNodeLike | undefined)[] = [undefined, undefined, undefined]
  const sources: (BufferSourceLike | undefined)[] = [undefined, undefined, undefined]
  const bufferCache = new Map<string, unknown>()
  const inflight = new Map<string, Promise<unknown>>()

  resetEnvelopes()

  const applyGainTarget = (index: number, target: number, durationMs: number): void => {
    configureEnvelope(index, target, durationMs)
    rampNode(ctx, gainNodes[index], target, durationMs)
    const name = BUS_NAMES[index]
    if (name !== undefined && options.onGainChange !== undefined) {
      options.onGainChange(name, getEnvelopeGain(index))
    }
  }

  const ensureGainNode = (index: number): GainNodeLike | undefined => {
    if (ctx === null) return undefined
    let node = gainNodes[index]
    if (node === undefined) {
      node = ctx.createGain()
      node.gain.value = 0
      node.connect(ctx.destination)
      gainNodes[index] = node
    }
    return node
  }

  const stopSource = (index: number): void => {
    const source = sources[index]
    if (source === undefined) return
    sources[index] = undefined
    try {
      source.stop()
      source.disconnect?.()
    } catch {
      return
    }
  }

  const loadBuffer = async (trackKey: string): Promise<unknown> => {
    const cached = bufferCache.get(trackKey)
    if (cached !== undefined) return cached
    const pending = inflight.get(trackKey)
    if (pending !== undefined) return pending
    if (ctx === null || options.fetchAudio === undefined) return null
    const promise = options
      .fetchAudio(trackKey)
      .then((data) => (ctx !== null && !disposed ? ctx.decodeAudioData(data) : null))
      .then((decoded) => {
        if (decoded !== null && !disposed) bufferCache.set(trackKey, decoded)
        return decoded
      })
      .finally(() => {
        inflight.delete(trackKey)
      })
    inflight.set(trackKey, promise)
    return promise
  }

  const startTrackIfReady = async (index: number, trackKey: string): Promise<void> => {
    if (disposed || !unlocked || ctx === null || options.fetchAudio === undefined) return
    const buffer = await loadBuffer(trackKey)
    if (disposed || buffer === null || activeTracks[index] !== trackKey || ctx === null) return
    stopSource(index)
    const node = ensureGainNode(index)
    if (node === undefined) return
    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.loop = true
    source.connect(node)
    source.start(0)
    sources[index] = source
    if (enabled[index] && !interrupted) {
      applyGainTarget(index, 1, fadeMs)
    }
  }

  const unlock = async (): Promise<boolean> => {
    if (disposed) return false
    try {
      if (ctx === null) ctx = createCtx()
      if (ctx.state === 'suspended') await ctx.resume()
      unlocked = true
      for (let i = 0; i < BUS_COUNT; i++) {
        ensureGainNode(i)
        const track = activeTracks[i]
        if (enabled[i] && !interrupted && track !== null && track !== undefined) {
          await startTrackIfReady(i, track)
        }
      }
      return true
    } catch {
      return false
    }
  }

  const applyCue = async (kind: CueKind, trackKey: string | null): Promise<void> => {
    if (disposed) return
    const bus = cueToBus(kind)
    const index = busIndex(bus)
    const previous = activeTracks[index]
    activeTracks[index] = trackKey
    if (trackKey === null) {
      applyGainTarget(index, 0, fadeMs)
      stopSource(index)
      return
    }
    if (previous === trackKey) {
      if (enabled[index] && !interrupted && unlocked) applyGainTarget(index, 1, fadeMs)
      return
    }
    if (!unlocked || !enabled[index] || interrupted) return
    applyGainTarget(index, 0, fadeMs)
    await startTrackIfReady(index, trackKey)
  }

  const setBusEnabled = (bus: AudioBusName, value: boolean): void => {
    if (disposed) return
    const index = busIndex(bus)
    enabled[index] = value
    if (!value) {
      applyGainTarget(index, 0, fadeMs)
      return
    }
    const track = activeTracks[index]
    if (unlocked && !interrupted && track !== null && track !== undefined) {
      if (sources[index] === undefined) {
        void startTrackIfReady(index, track)
      } else {
        applyGainTarget(index, 1, fadeMs)
      }
    }
  }

  const pauseForInterrupt = (): void => {
    if (disposed) return
    interrupted = true
    for (let i = 0; i < BUS_COUNT; i++) {
      applyGainTarget(i, 0, interruptFadeMs)
    }
  }

  const resumeFromInterrupt = (): void => {
    if (disposed) return
    interrupted = false
    if (!unlocked) return
    for (let i = 0; i < BUS_COUNT; i++) {
      if (enabled[i] && activeTracks[i] !== null) {
        if (sources[i] === undefined) {
          const track = activeTracks[i]
          if (track !== null && track !== undefined) void startTrackIfReady(i, track)
        } else {
          applyGainTarget(i, 1, interruptFadeMs)
        }
      }
    }
  }

  const step = (dtMs: number): number => {
    const active = stepEnvelopes(dtMs)
    for (let i = 0; i < BUS_COUNT; i++) {
      const name = BUS_NAMES[i]
      if (name !== undefined && options.onGainChange !== undefined) {
        options.onGainChange(name, getEnvelopeGain(i))
      }
    }
    return active
  }

  const dispose = async (): Promise<void> => {
    if (disposed) return
    disposed = true
    for (let i = 0; i < BUS_COUNT; i++) {
      stopSource(i)
      gainNodes[i]?.disconnect?.()
      gainNodes[i] = undefined
      enabled[i] = false
      activeTracks[i] = null
    }
    bufferCache.clear()
    inflight.clear()
    resetEnvelopes()
    const closing = ctx
    ctx = null
    unlocked = false
    if (closing !== null && closing.state !== 'closed') {
      try {
        await closing.close()
      } catch {
        return
      }
    }
  }

  return {
    unlock,
    isUnlocked: () => unlocked,
    isInterrupted: () => interrupted,
    applyCue,
    setBusEnabled,
    isBusEnabled: (bus) => enabled[busIndex(bus)] ?? false,
    getActiveTrack: (bus) => activeTracks[busIndex(bus)] ?? null,
    getGain: (bus) => getEnvelopeGain(busIndex(bus)),
    getLoadedTrackCount: () => bufferCache.size,
    pauseForInterrupt,
    resumeFromInterrupt,
    step,
    dispose,
  }
}
