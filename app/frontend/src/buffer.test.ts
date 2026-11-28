import { describe, expect, it } from 'vitest'
import { countCells, nextPixel, settle, type Pending } from './buffer'
import type { Cell } from './shapes'

const cells: Cell[] = [[5, 5], [6, 5], [5, 6]]
const motif = (id: number): Pending => ({ id, color: '#e50000', cells })

describe('buffer', () => {
  it('sends the first cell of the head motif as a pixel', () => {
    expect(nextPixel(motif(1))).toEqual({ x: 5, y: 5, color: '#e50000' })
  })

  it('drops one cell per confirmed draw, then the motif', () => {
    expect(settle([motif(1)], 1)).toEqual([{ id: 1, color: '#e50000', cells: [[6, 5], [5, 6]] }])
    expect(settle([{ ...motif(1), cells: [[5, 6]] }, motif(2)], 1).map((p) => p.id)).toEqual([2])
  })

  it('ignores a reply for a motif that is no longer at the head', () => {
    const queue = [motif(1), motif(2)]
    expect(settle(queue, 2)).toBe(queue)
    expect(settle([], 1)).toEqual([])
  })

  it('counts the pixels left to draw', () => {
    expect(countCells([motif(1), { ...motif(2), cells: [[0, 0]] }])).toBe(4)
  })
})
