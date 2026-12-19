import { describe, expect, it, vi } from 'vitest'
import {
  BUS_AMBIENCE,
  BUS_MUSIC,
  configureEnvelope,
  createAudioEngine,
  createPulseController,
  getEnvelopeGain,
  isEnvelopeActive,
  resetEnvelopes,
  stepEnvelopes,
} from '../src/index.ts'
import type { AudioContextLike, BufferSourceLike, GainNodeLike } from '../src/index.ts'

function createFakeAudioContext() {
  const createdGains: GainNodeLike[] = []
  const startedSources: BufferSourceLike[] = []
  let closed = false
  let resumeCalls = 0
  let decodeCalls = 0
  const ctx: AudioContextLike = {
    state: 'suspended',
    currentTime: 0,
    destination: {},
    createGain() {
      const node: GainNodeLike = {
        gain: {
          value: 0,
          cancelScheduledValues: vi.fn(),
          setValueAtTime: vi.fn(),
          linearRampToValueAtTime: vi.fn((target: number) => {
            node.gain.value = target
          }),
        },
        connect: vi.fn(),
        disconnect: vi.fn(),
      }
      createdGains.push(node)
      return node
    },
    createBufferSource() {
      const src: BufferSourceLike = {
        buffer: null,
        loop: false,
        connect: vi.fn(),
        disconnect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
      }
      startedSources.push(src)
      return src
    },
    async decodeAudioData(data: ArrayBuffer) {
      decodeCalls++
      return { bytes: data.byteLength }
    },
    async resume() {
      resumeCalls++
      ctx.state = 'running'
    },
    async close() {
      closed = true
      ctx.state = 'closed'
    },
  }
  return {
    ctx,
    createdGains,
    startedSources,
    get closed() {
      return closed
    },
    get resumeCalls() {
      return resumeCalls
    },
    get decodeCalls() {
      return decodeCalls
    },
  }
}

describe('envelope-frame', () => {
  it('ramps smoothly from 0 to 1, clamps bounds, and stays continuous on mid-fade retarget', () => {
    resetEnvelopes()
    expect(getEnvelopeGain(BUS_AMBIENCE)).toBe(0)
    expect(isEnvelopeActive(BUS_AMBIENCE)).toBe(false)

    configureEnvelope(BUS_AMBIENCE, 2, 100)
    expect(isEnvelopeActive(BUS_AMBIENCE)).toBe(true)

    stepEnvelopes(50)
    const midpoint = getEnvelopeGain(BUS_AMBIENCE)
    expect(midpoint).toBeCloseTo(0.5, 5)

    configureEnvelope(BUS_AMBIENCE, 0, 100)
    expect(getEnvelopeGain(BUS_AMBIENCE)).toBeCloseTo(midpoint, 5)

    stepEnvelopes(100)
    expect(getEnvelopeGain(BUS_AMBIENCE)).toBe(0)
    expect(isEnvelopeActive(BUS_AMBIENCE)).toBe(false)

    configureEnvelope(BUS_MUSIC, 0.75, 0)
    expect(getEnvelopeGain(BUS_MUSIC)).toBe(0.75)
    expect(isEnvelopeActive(BUS_MUSIC)).toBe(false)

    configureEnvelope(BUS_MUSIC, -5, 0)
    expect(getEnvelopeGain(BUS_MUSIC)).toBe(0)
  })
})

describe('createAudioEngine', () => {
  it('never creates AudioContext before unlock and caches lazy audio buffers', async () => {
    let contextCreations = 0
    const fake = createFakeAudioContext()
    const fetchAudio = vi.fn(async (_key: string) => new ArrayBuffer(16))

    const engine = createAudioEngine({
      createContext: () => {
        contextCreations++
        return fake.ctx
      },
      fetchAudio,
      fadeMs: 200,
      interruptFadeMs: 50,
    })

    engine.setBusEnabled('ambience', true)
    await engine.applyCue('ambience', 'rain')
    expect(contextCreations).toBe(0)
    expect(fetchAudio).not.toHaveBeenCalled()

    expect(await engine.unlock()).toBe(true)
    expect(contextCreations).toBe(1)
    expect(fake.resumeCalls).toBe(1)
    expect(fetchAudio).toHaveBeenCalledTimes(1)
    expect(engine.getLoadedTrackCount()).toBe(1)

    await engine.applyCue('ambience', 'wind')
    expect(fetchAudio).toHaveBeenCalledTimes(2)
    await engine.applyCue('ambience', 'rain')
    expect(fetchAudio).toHaveBeenCalledTimes(2)
    expect(fake.decodeCalls).toBe(2)

    engine.pauseForInterrupt()
    expect(engine.isInterrupted()).toBe(true)
    engine.step(50)
    expect(engine.getGain('ambience')).toBe(0)

    engine.resumeFromInterrupt()
    expect(engine.isInterrupted()).toBe(false)
    engine.step(50)
    expect(engine.getGain('ambience')).toBe(1)

    engine.setBusEnabled('ambience', false)
    engine.step(200)
    expect(engine.getGain('ambience')).toBe(0)

    await engine.dispose()
    expect(fake.closed).toBe(true)
    expect(engine.getLoadedTrackCount()).toBe(0)
  })
})

describe('createPulseController', () => {
  it('fires visual pulse with and without haptics and respects reduced motion', () => {
    const visuals: { active: boolean; intensity: number }[] = []
    const vibrate = vi.fn(async () => undefined)
    const supported = createPulseController({
      haptics: { isSupported: () => true, pulse: vibrate },
      reducedMotion: false,
      onVisualPulse: (active, intensity) => visuals.push({ active, intensity }),
    })

    supported.trigger([20, 30], 1)
    expect(vibrate).toHaveBeenCalledWith([20, 30])
    expect(visuals[0]).toEqual({ active: true, intensity: 1 })
    supported.clear()
    expect(visuals[1]).toEqual({ active: false, intensity: 0 })

    const fallbackVisuals: { active: boolean; intensity: number }[] = []
    const noHaptics = createPulseController({
      haptics: { isSupported: () => false, pulse: vibrate },
      reducedMotion: true,
      onVisualPulse: (active, intensity) => fallbackVisuals.push({ active, intensity }),
    })
    noHaptics.trigger(40, 1)
    expect(vibrate).toHaveBeenCalledTimes(1)
    expect(fallbackVisuals[0]).toEqual({ active: true, intensity: 0.35 })
  })
})
