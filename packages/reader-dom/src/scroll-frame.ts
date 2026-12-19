export type ScrollFrameCallback = (scrollY: number, deltaY: number, velocity: number, timestampMs: number) => void
export type RafSchedule = (callback: FrameRequestCallback) => number

export interface ScrollListenerTarget {
  readonly scrollY: number
  addEventListener(type: string, listener: EventListener): void
  removeEventListener(type: string, listener: EventListener): void
}

const SCROLL_STATE = new Float64Array(4)
const SCROLL_FLAGS = new Uint8Array(2)

let scrollTarget: ScrollListenerTarget | null = null
let frameCallback: ScrollFrameCallback | null = null
let rafSchedule: RafSchedule | null = null

export function onScrollFrame(timestampMs: number): void {
  SCROLL_FLAGS[0] = 0
  const nextY = SCROLL_STATE[1] ?? 0
  const prevY = SCROLL_STATE[0] ?? 0
  const prevTs = SCROLL_STATE[3] ?? 0
  const deltaY = nextY - prevY
  const dt = prevTs > 0 ? timestampMs - prevTs : 0
  const velocity = dt > 0 ? deltaY / dt : 0

  SCROLL_STATE[0] = nextY
  SCROLL_STATE[2] = velocity
  SCROLL_STATE[3] = timestampMs

  if (frameCallback !== null) {
    frameCallback(nextY, deltaY, velocity, timestampMs)
  }
}

export function onScrollEvent(): void {
  if (scrollTarget === null) return
  SCROLL_STATE[1] = scrollTarget.scrollY
  if (SCROLL_FLAGS[0] !== 0) return
  if (rafSchedule === null) return
  SCROLL_FLAGS[0] = 1
  rafSchedule(onScrollFrame)
}

export function attachScrollFrame(
  target: ScrollListenerTarget,
  callback: ScrollFrameCallback,
  scheduleFrame?: RafSchedule,
): void {
  detachScrollFrame()
  scrollTarget = target
  frameCallback = callback
  rafSchedule = scheduleFrame ?? (typeof requestAnimationFrame === 'function' ? requestAnimationFrame : null)
  SCROLL_STATE[0] = target.scrollY
  SCROLL_STATE[1] = target.scrollY
  SCROLL_STATE[2] = 0
  SCROLL_STATE[3] = 0
  SCROLL_FLAGS[0] = 0
  SCROLL_FLAGS[1] = 1
  target.addEventListener('scroll', onScrollEvent)
}

export function detachScrollFrame(): void {
  if (scrollTarget !== null && SCROLL_FLAGS[1] !== 0) {
    scrollTarget.removeEventListener('scroll', onScrollEvent)
  }
  scrollTarget = null
  frameCallback = null
  rafSchedule = null
  SCROLL_FLAGS[0] = 0
  SCROLL_FLAGS[1] = 0
}

export function getScrollFrameState(): Float64Array {
  return SCROLL_STATE
}
