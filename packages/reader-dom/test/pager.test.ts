import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { createWheelGesture, splitPages } from '../src/index.ts'

function stack(heights: readonly number[]) {
  const tops: number[] = []
  const bottoms: number[] = []
  let top = 0
  for (const height of heights) {
    tops.push(top)
    top += height
    bottoms.push(top)
  }
  return { tops, bottoms }
}

describe('splitPages', () => {
  it('fills a page with whole blocks and gives an oversized block its own page', () => {
    const { tops, bottoms } = stack([40, 40, 40, 300, 20])
    expect(splitPages(tops, bottoms, [0, 0, 0, 0, 0], 100)).toEqual([0, 2, 3, 4])
  })

  it('moves a heading to the page of the text that follows it', () => {
    const { tops, bottoms } = stack([40, 30, 60])
    expect(splitPages(tops, bottoms, [0, 1, 0], 100)).toEqual([0, 1])
  })

  it('always moves forward and covers every block', () => {
    fc.assert(fc.property(
      fc.array(fc.record({ height: fc.nat(400), heading: fc.integer({ min: 0, max: 1 }) }), { minLength: 1, maxLength: 60 }),
      fc.integer({ min: 1, max: 900 }),
      (blocks, height) => {
        const { tops, bottoms } = stack(blocks.map(block => block.height))
        const starts = splitPages(tops, bottoms, blocks.map(block => block.heading), height)
        expect(starts[0]).toBe(0)
        for (let i = 1; i < starts.length; i++) expect(starts[i]).toBeGreaterThan(starts[i - 1]!)
        for (const [page, start] of starts.entries()) {
          const end = (starts[page + 1] ?? blocks.length) - 1
          if (end > start) expect(bottoms[end]! - tops[start]!).toBeLessThanOrEqual(height)
        }
      },
    ))
  })
})

describe('createWheelGesture', () => {
  it('takes a long spin as one step', () => {
    const wheel = createWheelGesture()
    let steps = 0
    for (let time = 0; time < 5000; time += 16) if (wheel.accept(1, time)) steps++
    expect(steps).toBe(1)
  })

  it('accepts separate movements and holds back a quick change of direction', () => {
    const wheel = createWheelGesture()
    expect(wheel.accept(1, 0)).toBe(true)
    expect(wheel.accept(-1, 100)).toBe(false)
    expect(wheel.accept(1, 700)).toBe(true)
    expect(wheel.accept(0, 2000)).toBe(false)
    expect(wheel.accept(-1, 2300)).toBe(true)
  })
})
