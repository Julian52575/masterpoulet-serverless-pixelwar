import { describe, expect, it } from 'vitest'
import { SHAPES, shapeCells, type Brush, type Shape } from './shapes'

const brush = (shape: Shape, size: number, extra: Partial<Brush> = {}): Brush => ({ size, shape, outline: false, height: size, ...extra })

describe('shapeCells', () => {
  it('is a single pixel at size 1 for every shape', () => {
    for (const shape of SHAPES) {
      for (const outline of [false, true]) {
        expect(shapeCells(5, 5, brush(shape, 1, { outline, height: 9 }), 100)).toEqual([[5, 5]])
      }
    }
  })

  it('centers a square like the original brush, leaning bottom-right when even', () => {
    const cells = shapeCells(5, 5, brush('square', 4), 100)
    expect(cells).toHaveLength(16)
    expect([cells[0], cells[15]]).toEqual([[4, 4], [7, 7]])
  })

  it('keeps only the border cells in outline mode', () => {
    expect(shapeCells(5, 5, brush('square', 4, { outline: true }), 100)).toHaveLength(12)
    expect(shapeCells(5, 5, brush('rectangle', 6, { height: 3, outline: true }), 100)).toHaveLength(14)
  })

  it('stays inside its box and the grid', () => {
    for (const shape of SHAPES) {
      for (const [x, y] of shapeCells(50, 50, brush(shape, 16), 100)) {
        expect(x >= 43 && x <= 58 && y >= 43 && y <= 58).toBe(true)
      }
    }
    expect(shapeCells(0, 99, brush('circle', 16), 100).every(([x, y]) => x >= 0 && y < 100)).toBe(true)
  })

  it('lists distinct cells row by row, at most 256, as the backend expects', () => {
    for (const shape of SHAPES) {
      const cells = shapeCells(50, 50, brush(shape, 16), 100)
      const order = cells.map(([x, y]) => y * 1000 + x)
      expect(order).toEqual([...order].sort((a, b) => a - b))
      expect(new Set(order).size).toBe(order.length)
      expect(cells.length).toBeLessThanOrEqual(256)
    }
  })

  it('draws each shape distinctly', () => {
    const counts = SHAPES.map((s) => shapeCells(50, 50, brush(s, 11, { height: 5 }), 100).length)
    expect(new Set(counts).size).toBe(SHAPES.length)
  })
})
