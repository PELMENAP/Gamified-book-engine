export interface PulseHapticsLike {
  isSupported(): boolean
  pulse(patternMs: number | readonly number[]): Promise<void>
}

export interface PulseControllerOptions {
  haptics?: PulseHapticsLike | null
  onVisualPulse?: (active: boolean, intensity: number) => void
  onTextAlternative?: (text: string) => void
  reducedMotion?: boolean
}

export interface PulseController {
  trigger(patternMs?: number | readonly number[], intensity?: number): void
  clear(): void
  isReducedMotion(): boolean
  setReducedMotion(value: boolean): void
}

const REDUCED_INTENSITY_CAP = 0.35

function detectReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

export function createPulseController(options: PulseControllerOptions = {}): PulseController {
  let reducedMotion = options.reducedMotion ?? detectReducedMotion()
  const haptics = options.haptics ?? null

  const trigger = (patternMs: number | readonly number[] = 40, intensity = 1): void => {
    const clamped = !Number.isFinite(intensity) ? 0 : intensity < 0 ? 0 : intensity > 1 ? 1 : intensity
    if (!reducedMotion && haptics !== null && haptics.isSupported()) {
      void haptics.pulse(patternMs).catch(() => undefined)
    }
    const visualIntensity = reducedMotion ? Math.min(clamped, REDUCED_INTENSITY_CAP) : clamped
    options.onVisualPulse?.(true, visualIntensity)
    options.onTextAlternative?.(reducedMotion ? 'Спокойный ритм' : 'Пульс сцены')
  }

  const clear = (): void => {
    options.onVisualPulse?.(false, 0)
  }

  return {
    trigger,
    clear,
    isReducedMotion: () => reducedMotion,
    setReducedMotion: (value: boolean) => {
      reducedMotion = value
    },
  }
}
