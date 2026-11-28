import type { Cell } from './shapes'
import type { Pixel } from './tiles'

// Drops the cells that are already the user's own pixel in this color: repainting them would only spend quota.
// Cells not loaded yet are kept.
export function cellsToPaint(get: (x: number, y: number) => Pixel | undefined, cells: Cell[], color: string, userId: string) {
  const want = color.toLowerCase()
  return cells.filter(([x, y]) => {
    const p = get(x, y)
    return !(p && p.authorId === userId && p.color.toLowerCase() === want)
  })
}
