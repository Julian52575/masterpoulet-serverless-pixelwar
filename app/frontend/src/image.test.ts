import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ImageError, loadImage, MAX_IMAGE_SIDE, stampStroke, svgRaster, toStamp, type Raster } from './image'

// RGBA pixels, row by row.
const raster = (width: number, height: number, pixels: number[][]): Raster => ({
  width,
  height,
  data: Uint8ClampedArray.from(pixels.flat()),
})

let natural: { width: number; height: number }
let decodeFails: boolean
let drawn: { src: string; width: number; height: number }[]
let svgs: string[]

// jsdom neither decodes images nor paints canvases: a decoded image is natural×natural, and every drawn pixel is opaque red.
beforeEach(() => {
  natural = { width: 2, height: 1 }
  decodeFails = false
  drawn = []
  svgs = []
  vi.stubGlobal(
    'Image',
    class {
      onload = () => {}
      onerror = () => {}
      naturalWidth = natural.width
      naturalHeight = natural.height
      src = ''
      constructor() {
        queueMicrotask(() => (decodeFails ? this.onerror() : this.onload()))
      }
    },
  )
  let n = 0
  vi.stubGlobal('URL', {
    ...URL,
    createObjectURL: (blob: Blob) => {
      if (blob.type === 'image/svg+xml') void blob.text().then((t) => svgs.push(t))
      return `blob:${++n}`
    },
    revokeObjectURL: () => {},
  })
  HTMLCanvasElement.prototype.getContext = vi.fn().mockReturnValue({
    drawImage: (img: { src: string }, _x: number, _y: number, width: number, height: number) => drawn.push({ src: img.src, width, height }),
    getImageData: (_x: number, _y: number, w: number, h: number) => ({
      data: Uint8ClampedArray.from({ length: w * h * 4 }, (_, k) => (k % 4 === 0 || k % 4 === 3 ? 255 : 0)),
    }),
  })
})

afterEach(() => vi.unstubAllGlobals())

const file = (name: string, type: string, body = '') => new File([body], name, { type })

describe('toStamp', () => {
  it('keeps opaque pixels with their hex color and skips transparent ones', () => {
    const stamp = toStamp(raster(2, 2, [[255, 0, 0, 255], [0, 0, 0, 0], [0, 15, 255, 200], [1, 2, 3, 127]]))
    expect(Array.from(stamp.offsets)).toEqual([0, 0, 0, 1])
    expect(stamp.colors).toEqual(['#ff0000', '#000fff'])
    expect([stamp.width, stamp.height]).toEqual([2, 2])
  })
})

describe('stampStroke', () => {
  const stamp = toStamp(raster(3, 2, Array.from({ length: 6 }, (_, k) => [k, 0, 0, 255])))

  it('centers the image on the cursor like the brush shapes, one cell per pixel', () => {
    const { cells, color } = stampStroke(stamp, 10, 10, 100)
    expect(cells).toEqual([[9, 10], [10, 10], [11, 10], [9, 11], [10, 11], [11, 11]])
    expect(color).toEqual(['#000000', '#010000', '#020000', '#030000', '#040000', '#050000'])
  })

  it('drops the pixels that fall off the grid, keeping colors in line', () => {
    const { cells, color } = stampStroke(stamp, 0, 99, 100)
    expect(cells).toEqual([[0, 99], [1, 99]])
    expect(color).toEqual(['#010000', '#020000'])
  })
})

describe('loadImage', () => {
  it('reads a PNG or JPG at its own size', async () => {
    natural = { width: 3, height: 2 }
    const img = await loadImage(file('cat.png', 'image/png'))
    expect(img).toMatchObject({ name: 'cat.png', raster: { width: 3, height: 2 } })
    expect(await loadImage(file('cat.JPG', ''))).toHaveProperty('raster')
  })

  it(`accepts up to ${MAX_IMAGE_SIDE} pixels a side`, async () => {
    natural = { width: MAX_IMAGE_SIDE, height: 1 }
    await expect(loadImage(file('wide.png', 'image/png'))).resolves.toHaveProperty('raster')
    natural = { width: 1, height: MAX_IMAGE_SIDE + 1 }
    await expect(loadImage(file('tall.png', 'image/png'))).rejects.toThrow(/limited to 10000×10000.*1×10001/)
  })

  it('refuses other formats, empty and unreadable images', async () => {
    await expect(loadImage(file('a.gif', 'image/gif'))).rejects.toThrow(ImageError)
    natural = { width: 0, height: 0 }
    await expect(loadImage(file('a.png', 'image/png'))).rejects.toThrow(/empty/)
    decodeFails = true
    await expect(loadImage(file('a.png', 'image/png'))).rejects.toThrow(/Could not read/)
  })

  it('keeps an SVG as text, and refuses one that does not parse', async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="2"/>'
    expect(await loadImage(file('logo.svg', 'image/svg+xml', svg))).toEqual({ name: 'logo.svg', svg })
    await expect(loadImage(file('bad.svg', '', '<svg><oops'))).rejects.toThrow(/SVG could not be read/)
    await expect(loadImage(file('html.svg', '', '<html/>'))).rejects.toThrow(/SVG could not be read/)
  })
})

describe('svgRaster', () => {
  it('scales the longer side to the brush size, keeping the ratio', async () => {
    const r = await svgRaster('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="10"/>', 8)
    expect([r.width, r.height]).toEqual([8, 2])
    expect(drawn.at(-1)).toMatchObject({ width: 8, height: 2 })
    await vi.waitFor(() => expect(svgs.at(-1)).toMatch(/viewBox="0 0 40 10"/))
    expect(svgs.at(-1)).toMatch(/width="8" height="2"/)
  })

  it('takes the ratio from the viewBox, then falls back to a square', async () => {
    const tall = await svgRaster('<svg xmlns="http://www.w3.org/2000/svg" width="100%" viewBox="0 0 10 30"/>', 9)
    expect([tall.width, tall.height]).toEqual([3, 9])
    const bare = await svgRaster('<svg xmlns="http://www.w3.org/2000/svg"/>', 5)
    expect([bare.width, bare.height]).toEqual([5, 5])
  })

  it('never shrinks a side below one pixel', async () => {
    const r = await svgRaster('<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="1"/>', 10)
    expect([r.width, r.height]).toEqual([10, 1])
  })
})
