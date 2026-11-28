import { colorAt, type Stroke } from './brush'

// A buffered motif: the cells still to draw, sent one `POST /api/pixels` each, in order.
export type Pending = Stroke & { id: number }

export type PixelBody = { x: number; y: number; color: string }

export const nextPixel = (p: Pending): PixelBody => ({ x: p.cells[0][0], y: p.cells[0][1], color: colorAt(p.color, 0) })

// Drops the cell a 202 confirmed; a reply for a motif no longer at the head (e.g. after logout) is ignored.
export function settle(queue: Pending[], id: number): Pending[] {
  const head = queue[0]
  if (!head || head.id !== id) return queue
  if (head.cells.length <= 1) return queue.slice(1)
  const color = typeof head.color === 'string' ? head.color : head.color.slice(1)
  return [{ ...head, cells: head.cells.slice(1), color }, ...queue.slice(1)]
}

export const countCells = (queue: Pending[]) => queue.reduce((n, p) => n + p.cells.length, 0)
