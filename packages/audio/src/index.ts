export type {
  AudioBusName,
  AudioContextLike,
  AudioEngine,
  AudioEngineOptions,
  AudioParamLike,
  BufferSourceLike,
  GainNodeLike,
} from './engine.ts'
export { createAudioEngine } from './engine.ts'
export {
  BUS_AMBIENCE,
  BUS_COUNT,
  BUS_MUSIC,
  BUS_PULSE,
  configureEnvelope,
  getEnvelopeGain,
  isEnvelopeActive,
  resetEnvelopes,
  stepEnvelopes,
} from './envelope-frame.ts'
export type { PulseController, PulseControllerOptions, PulseHapticsLike } from './pulse.ts'
export { createPulseController } from './pulse.ts'
