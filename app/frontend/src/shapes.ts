// Brush shapes are worked out here only: the backend receives the resulting cells, row by row.
export const SHAPES = ['square', 'rectangle', 'circle', 'star', 'crescent'] as const
export type Shape = (typeof SHAPES)[number]
export type Brush = { size: number; shape: Shape; outline: boolean; height: number }
export type Cell = [number, number]

const inCircle = (px: number, py: number, w: number) => (px - w / 2) ** 2 + (py - w / 2) ** 2 <= (w / 2) ** 2

// The points reach the box's top but only cos(36°) of the radius below, so the star is lowered to sit centered.
function starPolygon(w: number) {
  const r = w / 2
  const cy = r + (r * (1 - Math.cos(Math.PI / 5))) / 2
  const points: Cell[] = []
  for (let k = 0; k < 10; k++) {
    const d = k % 2 === 0 ? r : r * 0.5
    const a = -Math.PI / 2 + (k * Math.PI) / 5
    points.push([r + d * Math.cos(a), cy + d * Math.sin(a)])
  }
  return points
}

function insideStar(px: number, py: number, w: number) {
  const poly = starPolygon(w)
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]
    const [xj, yj] = poly[j]
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

const TESTS: Record<Shape, (px: number, py: number, w: number) => boolean> = {
  square: () => true,
  rectangle: () => true,
  circle: inCircle,
  star: insideStar,
  crescent: (px, py, w) => inCircle(px, py, w) && (px - w * 0.8) ** 2 + (py - w / 2) ** 2 > (w * 0.4) ** 2,
}

export function shapeCells(x: number, y: number, { size, shape, outline, height }: Brush, gridSize: number): Cell[] {
  const w = size
  const h = shape === 'rectangle' && size > 1 ? height : size
  const left = x - Math.floor((w - 1) / 2)
  const top = y - Math.floor((h - 1) / 2)
  const test = TESTS[shape]

  const filled = new Set<string>()
  if (size > 1) {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) if (test(i + 0.5, j + 0.5, w)) filled.add(`${i},${j}`)
  }
  if (filled.size === 0) filled.add(`${x - left},${y - top}`)

  const has = (i: number, j: number) => filled.has(`${i},${j}`)
  const cells: Cell[] = []
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      if (!has(i, j)) continue
      if (outline && has(i - 1, j) && has(i + 1, j) && has(i, j - 1) && has(i, j + 1)) continue
      const cx = left + i
      const cy = top + j
      if (cx >= 0 && cy >= 0 && cx < gridSize && cy < gridSize) cells.push([cx, cy])
    }
  }
  return cells
}
