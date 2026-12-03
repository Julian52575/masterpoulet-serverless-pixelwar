import { describe, expect, it } from 'vitest'
import { countCells, enqueue, nextPixel, settle, type Pending } from './buffer'
import type { Cell } from './shapes'

const cells: Cell[] = [[5, 5], [6, 5], [5, 6]]
const motif = (id: number): Pending => ({ id, color: '#e50000', cells })
const sent = (x: number, y: number) => ({ x, y, color: '#e50000' })

describe('buffer', () => {
  it('sends the first cell of the head motif as a pixel', () => {
    expect(nextPixel(motif(1))).toEqual({ x: 5, y: 5, color: '#e50000' })
  })

  it('drops one cell per confirmed draw, then the motif', () => {
    expect(settle([motif(1)], 1, sent(5, 5))).toEqual([{ id: 1, color: '#e50000', cells: [[6, 5], [5, 6]] }])
    expect(settle([{ ...motif(1), cells: [[5, 6]] }, motif(2)], 1, sent(5, 6)).map((p) => p.id)).toEqual([2])
  })

  it('ignores a reply for a motif that is no longer at the head', () => {
    const queue = [motif(1), motif(2)]
    expect(settle(queue, 2, sent(5, 5))).toBe(queue)
    expect(settle([], 1, sent(5, 5))).toEqual([])
  })

  it('ignores a reply for a cell buffered again while it was being sent', () => {
    const queue = enqueue([motif(1)], { id: 2, color: '#000000', cells: [[5, 5]] })
    // The in-flight (5, 5) left motif 1: the reply must not take (6, 5) instead, nor the newer (5, 5).
    expect(settle(queue, 1, sent(5, 5))).toBe(queue)
  })

  it('counts the pixels left to draw', () => {
    expect(countCells([motif(1), { ...motif(2), cells: [[0, 0]] }])).toBe(4)
  })

  it('sends and drops per-cell colors along with their cells', () => {
    const image: Pending = { id: 1, cells, color: ['#000001', '#000002', '#000003'] }
    expect(nextPixel(image)).toEqual({ x: 5, y: 5, color: '#000001' })
    const [rest] = settle([image], 1, nextPixel(image))
    expect(rest).toEqual({ id: 1, cells: [[6, 5], [5, 6]], color: ['#000002', '#000003'] })
    expect(nextPixel(rest)).toEqual({ x: 6, y: 5, color: '#000002' })
  })

  it('keeps only the newest version of a pixel buffered again, moved to the end', () => {
    const image: Pending = { id: 1, cells: [[1, 1], [2, 1], [3, 1]], color: ['#000001', '#000002', '#000003'] }
    const queue = enqueue(enqueue([image], motif(2)), { id: 3, color: '#00ff00', cells: [[2, 1], [5, 5]] })
    expect(queue).toEqual([
      { id: 1, cells: [[1, 1], [3, 1]], color: ['#000001', '#000003'] },
      { id: 2, color: '#e50000', cells: [[6, 5], [5, 6]] },
      { id: 3, color: '#00ff00', cells: [[2, 1], [5, 5]] },
    ])
  })

  it('drops a motif left empty, and lets covered cells clear the queue without adding any', () => {
    expect(enqueue([motif(1)], { id: 2, color: '#000000', cells }).map((p) => p.id)).toEqual([2])
    expect(enqueue([motif(1)], { id: 2, color: '#000000', cells: [] }, [[5, 5], [6, 5]])).toEqual([{ ...motif(1), cells: [[5, 6]] }])
  })
})
