import { liveStrips, MAX_LIVE_STRIPS } from './strips'

const grid = (cols: number, rows: number) => {
  const out: [number, number][] = []
  for (let ty = 0; ty < rows; ty++) for (let tx = 0; tx < cols; tx++) out.push([tx, ty])
  return out
}
const view = { x: 0, y: 0, scale: 1 }

describe('liveStrips', () => {
  it('listens to every strip of up to 12 tiles', () => {
    const strips = liveStrips(grid(4, 3), view, 1024, 768, 256)
    expect(strips).toHaveLength(96)
    expect(new Set(strips.map((s) => s.tile)).size).toBe(12)
  })

  it('splits a tile into 8 strips of 32 columns', () => {
    const strips = liveStrips([[1, 0]], view, 256, 256, 256)
    expect(strips.map((s) => [s.x0, s.x1]).sort((a, b) => a[0] - b[0])).toEqual(
      [0, 1, 2, 3, 4, 5, 6, 7].map((s) => [256 + s * 32, 256 + s * 32 + 32]),
    )
  })

  it('keeps the 96 strips closest to the center between 13 and 16 tiles', () => {
    const strips = liveStrips(grid(4, 4), view, 1024, 1024, 256)
    expect(strips).toHaveLength(MAX_LIVE_STRIPS)
    // The center (512, 512) touches the 4 middle tiles: all their strips are live.
    for (const t of ['1_1', '2_1', '1_2', '2_2']) expect(strips.filter((s) => s.tile === t)).toHaveLength(8)
    // Corner tiles are only partly live: their outer strips are farthest.
    expect(strips.some((s) => s.key === '0_0_0')).toBe(false)
  })

  it('listens to nothing beyond 16 tiles', () => {
    expect(liveStrips(grid(17, 1), view, 17 * 256, 256, 256)).toEqual([])
  })
})
