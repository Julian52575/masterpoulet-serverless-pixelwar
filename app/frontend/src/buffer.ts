import type { Cell } from './shapes'

// A buffered motif: the cells still to draw, sent one `POST /api/pixels` each, in order.
export type Pending = { id: number; color: string; cells: Cell[] }

export type PixelBody = { x: number; y: number; color: string }

export const nextPixel = (p: Pending): PixelBody => ({ x: p.cells[0][0], y: p.cells[0][1], color: p.color })

// Drops the cell a 202 confirmed; a reply for a motif no longer at the head (e.g. after logout) is ignored.
export function settle(queue: Pending[], id: number): Pending[] {
  const head = queue[0]
  if (!head || head.id !== id) return queue
  return head.cells.length > 1 ? [{ ...head, cells: head.cells.slice(1) }, ...queue.slice(1)] : queue.slice(1)
}

export const countCells = (queue: Pending[]) => queue.reduce((n, p) => n + p.cells.length, 0)
