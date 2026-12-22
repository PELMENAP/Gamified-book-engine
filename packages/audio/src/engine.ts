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
  onended?: (() => void) | null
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
  invalidateTrack(trackKey: string): void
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
  const playingTracks: (string | null)[] = [null, null, null]
  const gainNodes: (GainNodeLike | undefined)[] = [undefined, undefined, undefined]
  const sources: (BufferSourceLike | undefined)[] = [undefined, undefined, undefined]
  const bufferCache = new Map<string, unknown>()
  const inflight = new Map<string, Promise<unknown>>()
  const revisions = new Uint32Array(BUS_COUNT)
  const retiring = new Map<BufferSourceLike, GainNodeLike>()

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
    playingTracks[index] = null
    if (source === undefined) return
    sources[index] = undefined
    try {
      source.stop()
      source.disconnect?.()
    } catch {
      return
    }
  }

  const retireSource = (index: number, durationMs: number): void => {
    const source = sources[index]
    const node = gainNodes[index]
    if (!ctx || !source || !node || !('onended' in source) || durationMs <= 0) {
      stopSource(index)
      return
    }
    playingTracks[index] = null
    sources[index] = undefined
    gainNodes[index] = undefined
    retiring.set(source, node)
    const detach = () => {
      source.onended = null
      source.disconnect?.()
      node.disconnect?.()
      retiring.delete(source)
    }
    source.onended = detach
    rampNode(ctx, node, 0, durationMs)
    try {
      source.stop(ctx.currentTime + durationMs / 1000)
    } catch {
      detach()
    }
  }

  const invalidateTrack = (trackKey: string): void => {
    bufferCache.delete(trackKey)
    inflight.delete(trackKey)
    for (let i = 0; i < BUS_COUNT; i++) {
      if (activeTracks[i] === trackKey) {
        revisions[i] = (revisions[i] ?? 0) + 1
        activeTracks[i] = null
      }
      if (playingTracks[i] === trackKey) {
        applyGainTarget(i, 0, interruptFadeMs)
        retireSource(i, interruptFadeMs)
      }
    }
  }

  const loadBuffer = async (trackKey: string): Promise<unknown> => {
    const cached = bufferCache.get(trackKey)
    if (cached !== undefined) {
      bufferCache.delete(trackKey)
      bufferCache.set(trackKey, cached)
      return cached
    }
    const pending = inflight.get(trackKey)
    if (pending !== undefined) return pending
    if (ctx === null || options.fetchAudio === undefined) return null
    const promise: Promise<unknown> = options
      .fetchAudio(trackKey)
      .then((data) => (ctx !== null && !disposed && inflight.get(trackKey) === promise ? ctx.decodeAudioData(data) : null))
      .then((decoded) => {
        if (decoded === null || disposed || inflight.get(trackKey) !== promise) return null
        bufferCache.set(trackKey, decoded)
        if (bufferCache.size > BUS_COUNT) {
          const oldest = bufferCache.keys().next()
          if (!oldest.done) bufferCache.delete(oldest.value)
        }
        return decoded
      })
      .finally(() => {
        if (inflight.get(trackKey) === promise) inflight.delete(trackKey)
      })
    inflight.set(trackKey, promise)
    return promise
  }

  const requested = (index: number, trackKey: string): boolean =>
    !disposed && unlocked && !interrupted && enabled[index] === true && activeTracks[index] === trackKey

  const startTrackIfReady = async (index: number, trackKey: string, durationMs = fadeMs): Promise<void> => {
    if (!requested(index, trackKey) || ctx === null || options.fetchAudio === undefined) return
    if (playingTracks[index] === trackKey) {
      applyGainTarget(index, 1, durationMs)
      return
    }
    const revision = revisions[index]
    const buffer = await loadBuffer(trackKey).catch(() => null)
    if (revisions[index] !== revision) return
    if (!requested(index, trackKey) || playingTracks[index] === trackKey || ctx === null) return
    if (buffer === null) {
      applyGainTarget(index, 0, durationMs)
      retireSource(index, durationMs)
      activeTracks[index] = null
      return
    }
    retireSource(index, durationMs)
    const node = ensureGainNode(index)
    if (node === undefined) return
    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.loop = true
    source.connect(node)
    source.start(0)
    sources[index] = source
    playingTracks[index] = trackKey
    applyGainTarget(index, 1, durationMs)
  }

  const unlock = async (): Promise<boolean> => {
    if (disposed) return false
    try {
      if (ctx === null) ctx = createCtx()
      if (ctx.state === 'suspended') await ctx.resume()
      if (disposed || ctx.state === 'closed') return false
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
    activeTracks[index] = trackKey
    if (trackKey === null) {
      applyGainTarget(index, 0, fadeMs)
      retireSource(index, fadeMs)
      return
    }
    if (!requested(index, trackKey)) return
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
    if (track !== null && track !== undefined) void startTrackIfReady(index, track)
  }

  const pauseForInterrupt = (): void => {
    if (disposed) return
    interrupted = true
    for (const node of retiring.values()) rampNode(ctx, node, 0, interruptFadeMs)
    for (let i = 0; i < BUS_COUNT; i++) {
      applyGainTarget(i, 0, interruptFadeMs)
    }
  }

  const resumeFromInterrupt = (): void => {
    if (disposed) return
    interrupted = false
    if (!unlocked) return
    for (let i = 0; i < BUS_COUNT; i++) {
      const track = activeTracks[i]
      if (track !== null && track !== undefined) void startTrackIfReady(i, track, interruptFadeMs)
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
    for (const [source, node] of retiring) {
      source.onended = null
      source.disconnect?.()
      node.disconnect?.()
    }
    retiring.clear()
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
    invalidateTrack,
    pauseForInterrupt,
    resumeFromInterrupt,
    step,
    dispose,
  }
}
