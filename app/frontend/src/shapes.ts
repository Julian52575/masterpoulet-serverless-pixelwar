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

function starTest(w: number) {
  const poly = starPolygon(w)
  return (px: number, py: number) => {
    let inside = false
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i]
      const [xj, yj] = poly[j]
      if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside
    }
    return inside
  }
}

const TESTS: Record<Shape, (w: number) => (px: number, py: number) => boolean> = {
  square: () => () => true,
  rectangle: () => () => true,
  circle: (w) => (px, py) => inCircle(px, py, w),
  star: starTest,
  crescent: (w) => (px, py) => inCircle(px, py, w) && (px - w * 0.8) ** 2 + (py - w / 2) ** 2 > (w * 0.4) ** 2,
}

// Offsets (i, j) from the brush's top-left corner, row by row. Hover asks for the same brush
// on every move, and a 1000-wide brush takes about a second to work out, so the last one is kept.
let lastMask: { key: string; offsets: Int32Array } | null = null

function maskOffsets(w: number, h: number, shape: Shape, outline: boolean, single: [number, number]): Int32Array {
  const key = `${shape},${w},${h},${outline},${single}`
  if (lastMask?.key === key) return lastMask.offsets

  const filled = new Uint8Array(w * h)
  let count = 0
  if (w > 1) {
    const test = TESTS[shape](w)
    for (let j = 0; j < h; j++)
      for (let i = 0; i < w; i++)
        if (test(i + 0.5, j + 0.5)) {
          filled[j * w + i] = 1
          count++
        }
  }
  if (count === 0) filled[single[1] * w + single[0]] = 1

  const has = (i: number, j: number) => i >= 0 && j >= 0 && i < w && j < h && filled[j * w + i] === 1
  const out: number[] = []
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      if (!filled[j * w + i]) continue
      if (outline && has(i - 1, j) && has(i + 1, j) && has(i, j - 1) && has(i, j + 1)) continue
      out.push(i, j)
    }
  }
  const offsets = Int32Array.from(out)
  lastMask = { key, offsets }
  return offsets
}

export function shapeCells(x: number, y: number, { size, shape, outline, height }: Brush, gridSize: number): Cell[] {
  const w = size
  const h = shape === 'rectangle' && size > 1 ? height : size
  const left = x - Math.floor((w - 1) / 2)
  const top = y - Math.floor((h - 1) / 2)
  const offsets = maskOffsets(w, h, shape, outline, [x - left, y - top])

  const cells: Cell[] = []
  for (let k = 0; k < offsets.length; k += 2) {
    const cx = left + offsets[k]
    const cy = top + offsets[k + 1]
    if (cx >= 0 && cy >= 0 && cx < gridSize && cy < gridSize) cells.push([cx, cy])
  }
  return cells
}
