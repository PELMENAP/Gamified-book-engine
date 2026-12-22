const CELLS = 3
const CELL = 12
const SIZE = CELLS * CELL
const EDGE = SIZE + 1
const FNV_OFFSET = 2166136261
const FNV_PRIME = 16777619
const SHAPES = 7
const QUARTERS = ['', 'scale(-1 1)', 'scale(1 -1)', 'scale(-1 -1)'] as const
const TRANSPOSE = 'matrix(0 1 1 0 0 0)'

export interface OrnamentPaths {
  lines: string
  fills: string
}

function hash(seed: string): number {
  let value = FNV_OFFSET
  for (let i = 0; i < seed.length; i++) value = Math.imul(value ^ seed.charCodeAt(i), FNV_PRIME)
  return value >>> 0
}

function scramble(state: number): number {
  let value = state
  value ^= value << 13
  value ^= value >>> 17
  value ^= value << 5
  return value >>> 0
}

export function ornamentPaths(seed: string): OrnamentPaths {
  let state = hash(seed) || 1
  let lines = ''
  let fills = ''
  for (let row = 0; row < CELLS; row++) {
    for (let column = row; column < CELLS; column++) {
      state = scramble(state)
      const x = column * CELL
      const y = row * CELL
      const end = x + CELL
      const bottom = y + CELL
      const middleX = x + CELL / 2
      const middleY = y + CELL / 2
      const shape = row === 0 && column === 0 ? 2 + (state % (SHAPES - 2)) : state % SHAPES
      if (shape === 1) lines += `M${x} ${bottom}A${CELL} ${CELL} 0 0 1 ${end} ${y}`
      else if (shape === 2) lines += `M${x} ${y}A${CELL} ${CELL} 0 0 0 ${end} ${bottom}M${x} ${middleY}A${CELL / 2} ${CELL / 2} 0 0 0 ${middleX} ${bottom}`
      else if (shape === 3) fills += `M${x} ${y}Q${end} ${y} ${end} ${bottom}Q${x} ${bottom} ${x} ${y}Z`
      else if (shape === 4) fills += `M${middleX} ${y + 2}L${end - 2} ${middleY}L${middleX} ${bottom - 2}L${x + 2} ${middleY}Z`
      else if (shape === 5) lines += `M${x} ${y}L${end} ${bottom}M${x} ${bottom}L${end} ${y}`
      else if (shape === 6) lines += `M${end} ${y}A${CELL} ${CELL} 0 0 1 ${x} ${bottom}M${end} ${middleY}A${CELL / 2} ${CELL / 2} 0 0 1 ${middleX} ${bottom}`
    }
  }
  return { lines, fills }
}

export function Ornament({ seed, className }: { seed: string; className?: string }) {
  const { lines, fills } = ornamentPaths(seed)
  const tile = (transform: string) => (
    <g key={transform} {...(transform ? { transform } : {})}>
      <path d={lines} fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
      <path d={fills} fill="currentColor" />
    </g>
  )
  return (
    <svg class={className ?? 'gbe-ornament'} viewBox={`${-EDGE} ${-EDGE} ${EDGE * 2} ${EDGE * 2}`} aria-hidden="true" focusable="false">
      {QUARTERS.map(quarter => (
        <g key={quarter} {...(quarter ? { transform: quarter } : {})}>
          {tile('')}
          {tile(TRANSPOSE)}
        </g>
      ))}
    </svg>
  )
}
