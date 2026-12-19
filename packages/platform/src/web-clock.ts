import { SEASON_AUTUMN, SEASON_SPRING, SEASON_SUMMER, SEASON_WINTER } from '@gbe/format'
import type { TimeState } from '@gbe/format'
import type { ClockPort } from './ports.ts'

export interface WebClockOptions {
  now?: () => Date
}

function seasonFromMonth(month: number): number {
  if (month === 11 || month === 0 || month === 1) return SEASON_WINTER
  if (month >= 2 && month <= 4) return SEASON_SPRING
  if (month >= 5 && month <= 7) return SEASON_SUMMER
  return SEASON_AUTUMN
}

export function createWebClock(options: WebClockOptions = {}): ClockPort {
  const now = options.now ?? (() => new Date())
  return {
    nowMs(): number {
      return now().getTime()
    },
    getTimeState(): TimeState {
      const date = now()
      const hour = date.getHours()
      return {
        night: hour < 6 || hour >= 22,
        season: seasonFromMonth(date.getMonth()),
      }
    },
  }
}
