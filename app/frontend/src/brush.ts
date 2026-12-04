import type { Cell } from './shapes'
import type { Pixel } from './tiles'

// What one click paints: a single color for every cell (brush shapes), or one color per cell (images).
export type Stroke = { cells: Cell[]; color: string | string[] }

export const colorAt = (color: string | string[], i: number) => (typeof color === 'string' ? color : color[i])

// Drops the cells that are already the user's own pixel in this color: repainting them would only spend quota.
// Cells not loaded yet are kept.
export function cellsToPaint(get: (x: number, y: number) => Pixel | undefined, { cells, color }: Stroke, userId: string): Stroke {
  const kept: Cell[] = []
  const colors: string[] = []
  cells.forEach(([x, y], i) => {
    const want = colorAt(color, i)
    const p = get(x, y)
    if (p && p.authorId === userId && p.color.toLowerCase() === want.toLowerCase()) return
    kept.push([x, y])
    colors.push(want)
  })
  return { cells: kept, color: typeof color === 'string' ? color : colors }
}
