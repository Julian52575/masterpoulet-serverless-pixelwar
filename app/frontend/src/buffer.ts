import { colorAt, type Stroke } from './brush'
import type { Cell } from './shapes'

// A buffered motif: the cells still to draw, sent one `POST /api/pixels` each, in order.
export type Pending = Stroke & { id: number }

export type PixelBody = { x: number; y: number; color: string }

export const nextPixel = (p: Pending): PixelBody => ({ x: p.cells[0][0], y: p.cells[0][1], color: colorAt(p.color, 0) })

const without = (p: Pending, drop: (cell: Cell) => boolean): Pending => {
  const cells: Cell[] = []
  const colors: string[] = []
  p.cells.forEach((cell, i) => {
    if (drop(cell)) return
    cells.push(cell)
    colors.push(colorAt(p.color, i))
  })
  return { ...p, cells, color: typeof p.color === 'string' ? p.color : colors }
}

// Queues a motif, taking `covered` (its cells by default) out of the motifs already queued: a pixel
// buffered again keeps only its newest version, drawn last.
export function enqueue(queue: Pending[], motif: Pending, covered: Cell[] = motif.cells): Pending[] {
  const keys = new Set(covered.map(([x, y]) => `${x},${y}`))
  const kept = queue.map((p) => without(p, ([x, y]) => keys.has(`${x},${y}`))).filter((p) => p.cells.length)
  return motif.cells.length ? [...kept, motif] : kept
}

// Drops the cell a 202 confirmed. Ignored when that cell left the head meanwhile: its motif was
// dropped (e.g. after logout) or the cell was buffered again, and that newer version still has to be sent.
export function settle(queue: Pending[], id: number, { x, y }: PixelBody): Pending[] {
  const head = queue[0]
  if (!head || head.id !== id) return queue
  const i = head.cells.findIndex(([cx, cy]) => cx === x && cy === y)
  if (i < 0) return queue
  const rest = without(head, (cell) => cell === head.cells[i])
  return rest.cells.length ? [rest, ...queue.slice(1)] : queue.slice(1)
}

export const countCells = (queue: Pending[]) => queue.reduce((n, p) => n + p.cells.length, 0)
