export type Pixel = { x: number; y: number; color: string; author: string; authorId?: string; updatedAt?: string }
export type View = { x: number; y: number; scale: number }

type Tile = {
  canvas: HTMLCanvasElement
  ctx: CanvasRenderingContext2D | null
  meta: Map<string, Pixel>
  gen: number
  seen: number
}

const isNewer = (a: Pixel, b: Pixel | undefined) => !b || (a.updatedAt ?? '') >= (b.updatedAt ?? '')

// Each tile is painted once into its own small canvas; a frame is just one drawImage per visible tile.
export class TileCache {
  private readonly tiles = new Map<string, Tile>()
  private gen = 0
  private clock = 0

  constructor(
    readonly tileSize: number,
    readonly gridSize: number,
    readonly maxTiles = 200,
  ) {}

  has(tx: number, ty: number) {
    return this.tiles.has(`${tx},${ty}`)
  }

  // Creates a blank tile before its data arrives, so live deltas are not lost meanwhile.
  open(tx: number, ty: number) {
    const canvas = document.createElement('canvas')
    canvas.width = this.tileSize
    canvas.height = this.tileSize
    const tile = { canvas, ctx: canvas.getContext('2d'), meta: new Map(), gen: this.gen, seen: this.clock }
    this.blank(tile)
    this.tiles.set(`${tx},${ty}`, tile)
    return this.gen
  }

  // Merges a fetched tile, keeping any pixel a live delta already made newer.
  fill(tx: number, ty: number, gen: number, pixels: Pixel[]) {
    const tile = this.tiles.get(`${tx},${ty}`)
    if (!tile || gen !== this.gen || tile.gen !== gen) return false
    for (const p of pixels) this.paint(tile, p)
    return true
  }

  drop(tx: number, ty: number, gen: number) {
    if (this.tiles.get(`${tx},${ty}`)?.gen === gen) this.tiles.delete(`${tx},${ty}`)
  }

  // Deltas for tiles not in the cache are ignored: those tiles are fetched fresh when they come into view.
  apply(p: Pixel) {
    const tile = this.tiles.get(`${Math.floor(p.x / this.tileSize)},${Math.floor(p.y / this.tileSize)}`)
    if (!tile) return false
    this.paint(tile, p)
    return true
  }

  get(x: number, y: number) {
    return this.tiles.get(`${Math.floor(x / this.tileSize)},${Math.floor(y / this.tileSize)}`)?.meta.get(`${x},${y}`)
  }

  // In-flight tile fetches started before the clear are discarded by the generation bump.
  clear() {
    this.gen++
    for (const tile of this.tiles.values()) {
      tile.meta.clear()
      tile.gen = this.gen
      this.blank(tile)
    }
  }

  // Drops cached tiles overlapping a changed rectangle (end-exclusive) so they are fetched fresh.
  invalidate(r: { x0: number; y0: number; x1: number; y1: number }) {
    const t = this.tileSize
    let dropped = false
    for (let ty = Math.floor(r.y0 / t); ty <= Math.floor((r.y1 - 1) / t); ty++) {
      for (let tx = Math.floor(r.x0 / t); tx <= Math.floor((r.x1 - 1) / t); tx++) {
        dropped = this.tiles.delete(`${tx},${ty}`) || dropped
      }
    }
    return dropped
  }

  reset() {
    this.gen++
    this.tiles.clear()
  }

  visible(view: View, width: number, height: number) {
    const last = Math.ceil(this.gridSize / this.tileSize) - 1
    const t = this.tileSize
    const x0 = Math.max(0, Math.floor(view.x / t))
    const y0 = Math.max(0, Math.floor(view.y / t))
    const x1 = Math.min(last, Math.floor((view.x + width / view.scale) / t))
    const y1 = Math.min(last, Math.floor((view.y + height / view.scale) / t))
    const out: [number, number][] = []
    for (let ty = y0; ty <= y1; ty++) for (let tx = x0; tx <= x1; tx++) out.push([tx, ty])
    return out
  }

  // Tiles only hold painted pixels: `transparent` leaves never-painted ones showing the page behind.
  draw(ctx: CanvasRenderingContext2D, view: View, width: number, height: number, { transparent = false } = {}) {
    this.clock++
    const s = view.scale
    ctx.clearRect(0, 0, width, height)
    const edge = this.gridSize * s
    ctx.save()
    if (transparent) {
      // Without the sheet, a dashed frame is what still shows where the grid ends.
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.5)'
      ctx.lineWidth = 1
      ctx.setLineDash?.([6, 4])
      ctx.strokeRect(-view.x * s - 0.5, -view.y * s - 0.5, edge + 1, edge + 1)
    } else {
      // The grid is a white sheet with a soft shadow so its edges stand out from the page.
      ctx.shadowColor = 'rgba(0, 0, 0, 0.45)'
      ctx.shadowBlur = 24
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(-view.x * s, -view.y * s, edge, edge)
    }
    ctx.restore()
    ctx.imageSmoothingEnabled = false
    const t = this.tileSize
    for (const [tx, ty] of this.visible(view, width, height)) {
      const tile = this.tiles.get(`${tx},${ty}`)
      if (!tile) continue
      tile.seen = this.clock
      ctx.drawImage(tile.canvas, (tx * t - view.x) * s, (ty * t - view.y) * s, t * s, t * s)
    }
  }

  // Bounds memory: drops the least recently drawn tiles beyond `maxTiles`.
  evict() {
    if (this.tiles.size <= this.maxTiles) return
    const oldest = [...this.tiles].sort((a, b) => a[1].seen - b[1].seen)
    for (const [key] of oldest.slice(0, this.tiles.size - this.maxTiles)) this.tiles.delete(key)
  }

  get size() {
    return this.tiles.size
  }

  private paint(tile: Tile, p: Pixel) {
    const key = `${p.x},${p.y}`
    if (!isNewer(p, tile.meta.get(key))) return
    tile.meta.set(key, p)
    if (!tile.ctx) return
    tile.ctx.fillStyle = p.color
    tile.ctx.fillRect(p.x % this.tileSize, p.y % this.tileSize, 1, 1)
  }

  // Left clear: draw() puts the white sheet under the tiles unless unpainted pixels are transparent.
  private blank(tile: Tile) {
    tile.ctx?.clearRect(0, 0, this.tileSize, this.tileSize)
  }
}

// Below this zoom the lines would cover more of the screen than the pixels do.
export const GRID_MIN_SCALE = 4

export type GridLines = { stepX?: number; stepY?: number; lineWidth?: number; minScale?: number }

// Black lines every `step` pixels (1 = between pixels, like table cells); only the on-screen part is stroked.
export function drawGridLines(
  ctx: CanvasRenderingContext2D,
  view: View,
  width: number,
  height: number,
  gridSize: number,
  { stepX = 1, stepY = 1, lineWidth = 1, minScale = GRID_MIN_SCALE }: GridLines = {},
) {
  const s = view.scale
  if (s < minScale) return
  const vx0 = Math.max(0, view.x)
  const vy0 = Math.max(0, view.y)
  const vx1 = Math.min(gridSize, view.x + width / s)
  const vy1 = Math.min(gridSize, view.y + height / s)
  if (vx0 >= vx1 || vy0 >= vy1) return
  // Lines span the visible grid; their positions snap to the step, plus the grid's far edge.
  const y0 = Math.floor(vy0)
  const y1 = Math.ceil(vy1)
  const x0 = Math.floor(vx0)
  const x1 = Math.ceil(vx1)
  const lines = (lo: number, hi: number, step: number) => {
    const out: number[] = []
    for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) out.push(v)
    if (hi === gridSize && out[out.length - 1] !== gridSize) out.push(gridSize)
    return out
  }
  // Odd widths need a half-pixel offset to stay crisp instead of blurred over two device pixels.
  const off = lineWidth % 2 ? 0.5 : 0
  const sx = (x: number) => Math.round((x - view.x) * s) + off
  const sy = (y: number) => Math.round((y - view.y) * s) + off
  ctx.save()
  ctx.strokeStyle = '#000000'
  ctx.lineWidth = lineWidth
  ctx.beginPath()
  for (const x of lines(vx0, x1, stepX)) {
    ctx.moveTo(sx(x), sy(y0))
    ctx.lineTo(sx(x), sy(y1))
  }
  for (const y of lines(vy0, y1, stepY)) {
    ctx.moveTo(sx(x0), sy(y))
    ctx.lineTo(sx(x1), sy(y))
  }
  ctx.stroke()
  ctx.restore()
}

// Translucent cells over the canvas, e.g. the brush preview under the cursor.
// `color` is either one color for all cells or one per cell.
export function fillCells(ctx: CanvasRenderingContext2D, view: View, cells: [number, number][], color: string | string[], alpha: number) {
  const s = view.scale
  ctx.save()
  ctx.globalAlpha = alpha
  if (typeof color === 'string') ctx.fillStyle = color
  // Big brushes reach far off screen; skipping those cells keeps each frame cheap.
  const { width, height } = ctx.canvas ?? { width: Infinity, height: Infinity }
  cells.forEach(([x, y], i) => {
    const px = (x - view.x) * s
    const py = (y - view.y) * s
    if (px + s < 0 || py + s < 0 || px > width || py > height) return
    if (typeof color !== 'string') ctx.fillStyle = color[i]
    ctx.fillRect(px, py, s, s)
  })
  ctx.restore()
}
