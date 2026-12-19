export const BUS_AMBIENCE = 0
export const BUS_MUSIC = 1
export const BUS_PULSE = 2
export const BUS_COUNT = 3

const CURRENT_GAIN = new Float32Array(BUS_COUNT)
const START_GAIN = new Float32Array(BUS_COUNT)
const TARGET_GAIN = new Float32Array(BUS_COUNT)
const ELAPSED_MS = new Float32Array(BUS_COUNT)
const DURATION_MS = new Float32Array(BUS_COUNT)
const ACTIVE_MASK = new Uint8Array(BUS_COUNT)

function clampUnit(value: number): number {
  if (!Number.isFinite(value)) return 0
  if (value < 0) return 0
  if (value > 1) return 1
  return value
}

export function resetEnvelopes(): void {
  for (let i = 0; i < BUS_COUNT; i++) {
    CURRENT_GAIN[i] = 0
    START_GAIN[i] = 0
    TARGET_GAIN[i] = 0
    ELAPSED_MS[i] = 0
    DURATION_MS[i] = 0
    ACTIVE_MASK[i] = 0
  }
}

export function configureEnvelope(bus: number, targetGain: number, durationMs: number): void {
  if (bus < 0 || bus >= BUS_COUNT) return
  const clampedTarget = clampUnit(targetGain)
  const current = CURRENT_GAIN[bus] ?? 0
  START_GAIN[bus] = current
  TARGET_GAIN[bus] = clampedTarget
  ELAPSED_MS[bus] = 0
  if (!Number.isFinite(durationMs) || durationMs <= 0 || current === clampedTarget) {
    CURRENT_GAIN[bus] = clampedTarget
    DURATION_MS[bus] = 0
    ACTIVE_MASK[bus] = 0
    return
  }
  DURATION_MS[bus] = durationMs
  ACTIVE_MASK[bus] = 1
}

export function getEnvelopeGain(bus: number): number {
  if (bus < 0 || bus >= BUS_COUNT) return 0
  return CURRENT_GAIN[bus] ?? 0
}

export function isEnvelopeActive(bus: number): boolean {
  if (bus < 0 || bus >= BUS_COUNT) return false
  return ACTIVE_MASK[bus] === 1
}

export function stepEnvelopes(dtMs: number): number {
  if (!Number.isFinite(dtMs) || dtMs <= 0) {
    let stillActive = 0
    for (let i = 0; i < BUS_COUNT; i++) {
      if (ACTIVE_MASK[i] === 1) stillActive++
    }
    return stillActive
  }
  let remaining = 0
  for (let i = 0; i < BUS_COUNT; i++) {
    if (ACTIVE_MASK[i] !== 1) continue
    const duration = DURATION_MS[i] ?? 0
    const nextElapsed = (ELAPSED_MS[i] ?? 0) + dtMs
    if (duration <= 0 || nextElapsed >= duration) {
      CURRENT_GAIN[i] = TARGET_GAIN[i] ?? 0
      ELAPSED_MS[i] = duration
      ACTIVE_MASK[i] = 0
      continue
    }
    ELAPSED_MS[i] = nextElapsed
    const t = nextElapsed / duration
    const smooth = t * t * (3 - 2 * t)
    const start = START_GAIN[i] ?? 0
    const target = TARGET_GAIN[i] ?? 0
    CURRENT_GAIN[i] = clampUnit(start + (target - start) * smooth)
    remaining++
  }
  return remaining
}
