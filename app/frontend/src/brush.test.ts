import { describe, expect, it } from 'vitest'
import { cellsToPaint } from './brush'
import type { Cell } from './shapes'
import type { Pixel } from './tiles'

const ME = '80351110224678912'
const grid = (pixels: Pixel[]) => {
  const m = new Map(pixels.map((p) => [`${p.x},${p.y}`, p]))
  return (x: number, y: number) => m.get(`${x},${y}`)
}
const mine = (x: number, y: number, color = '#e50000'): Pixel => ({ x, y, color, author: 'me', authorId: ME })

describe('cellsToPaint', () => {
  it('skips your own pixel in the same color, whatever the hex case', () => {
    expect(cellsToPaint(grid([mine(1, 1)]), [[1, 1]], '#E50000', ME)).toEqual([])
  })

  it('keeps another color, another author, or an unknown cell', () => {
    const cells: Cell[] = [[1, 1], [2, 1], [3, 1]]
    const get = grid([mine(1, 1, '#000000'), { ...mine(2, 1), authorId: '1' }])
    expect(cellsToPaint(get, cells, '#e50000', ME)).toEqual(cells)
  })

  it('filters a brush pixel by pixel, keeping the order', () => {
    const cells: Cell[] = [[1, 1], [2, 1], [1, 2], [2, 2]]
    expect(cellsToPaint(grid([mine(2, 1), mine(1, 2)]), cells, '#e50000', ME)).toEqual([[1, 1], [2, 2]])
  })
})
