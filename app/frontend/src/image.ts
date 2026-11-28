import type { Stroke } from './brush'
import type { Cell } from './shapes'

export const MAX_IMAGE_SIDE = 10000
// Antialiased edges are half see-through: below this alpha a pixel counts as transparent.
const MIN_ALPHA = 128
export const IMAGE_ACCEPT = 'image/png,image/jpeg,image/svg+xml,.png,.jpg,.jpeg,.svg'

export type Raster = { width: number; height: number; data: Uint8ClampedArray }
// PNG/JPG keep their pixels one to one; an SVG is kept as text and redrawn at each brush size.
export type ImageSource = { name: string; raster: Raster } | { name: string; svg: string }
// The opaque pixels as (i, j) offsets from the image's top-left corner, row by row, with their colors.
export type Stamp = { width: number; height: number; offsets: Int32Array; colors: string[] }

export class ImageError extends Error {}

const kindOf = (file: File) => {
  const name = file.name.toLowerCase()
  if (file.type === 'image/svg+xml' || name.endsWith('.svg')) return 'svg'
  if (['image/png', 'image/jpeg'].includes(file.type) || /\.(png|jpe?g)$/.test(name)) return 'raster'
  return null
}

function decode(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new ImageError('Could not read this image'))
    img.src = src
  })
}

// Draws the image at the given size, or its own, and reads its pixels back.
async function rasterize(blob: Blob, size?: { width: number; height: number }): Promise<Raster> {
  const url = URL.createObjectURL(blob)
  try {
    const img = await decode(url)
    const { width, height } = size ?? { width: img.naturalWidth, height: img.naturalHeight }
    if (!width || !height) throw new ImageError('This image is empty')
    if (width > MAX_IMAGE_SIDE || height > MAX_IMAGE_SIDE)
      throw new ImageError(`Images are limited to ${MAX_IMAGE_SIDE}×${MAX_IMAGE_SIDE} pixels (this one is ${width}×${height})`)
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new ImageError('Could not read this image')
    ctx.drawImage(img, 0, 0, width, height)
    return { width, height, data: ctx.getImageData(0, 0, width, height).data }
  } finally {
    URL.revokeObjectURL(url)
  }
}

function parseSvg(text: string) {
  const root = new DOMParser().parseFromString(text, 'image/svg+xml').documentElement
  if (root.nodeName.toLowerCase() !== 'svg' || root.getElementsByTagName('parsererror').length)
    throw new ImageError('This SVG could not be read')
  return root
}

// Percentages and missing attributes carry no size, so the viewBox (then a square) gives the ratio.
function svgSize(root: Element) {
  const attr = (name: string) => {
    const v = root.getAttribute(name)
    return v && !v.trim().endsWith('%') ? Number.parseFloat(v) : NaN
  }
  const box = (root.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(Number)
  const width = attr('width') || box[2] || 1
  const height = attr('height') || box[3] || 1
  return { width, height }
}

export async function loadImage(file: File): Promise<ImageSource> {
  const kind = kindOf(file)
  if (!kind) throw new ImageError('Only PNG, JPG and SVG images are supported')
  if (kind === 'raster') return { name: file.name, raster: await rasterize(file) }
  const svg = await file.text()
  parseSvg(svg)
  return { name: file.name, svg }
}

// The longer side matches the brush size, so the SVG fits the brush box like the other shapes.
export async function svgRaster(svg: string, size: number): Promise<Raster> {
  const root = parseSvg(svg)
  const own = svgSize(root)
  const scale = size / Math.max(own.width, own.height)
  const width = Math.max(1, Math.round(own.width * scale))
  const height = Math.max(1, Math.round(own.height * scale))
  // Without a viewBox, a new width/height would crop the drawing instead of scaling it.
  if (!root.getAttribute('viewBox')) root.setAttribute('viewBox', `0 0 ${own.width} ${own.height}`)
  root.setAttribute('width', String(width))
  root.setAttribute('height', String(height))
  root.setAttribute('preserveAspectRatio', 'none')
  const blob = new Blob([new XMLSerializer().serializeToString(root)], { type: 'image/svg+xml' })
  return rasterize(blob, { width, height })
}

const hex = (r: number, g: number, b: number) => `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`

// Worked out once per image: hovering only moves the stamp.
export function toStamp({ width, height, data }: Raster): Stamp {
  const offsets: number[] = []
  const colors: string[] = []
  for (let j = 0; j < height; j++)
    for (let i = 0; i < width; i++) {
      const k = (j * width + i) * 4
      if (data[k + 3] < MIN_ALPHA) continue
      offsets.push(i, j)
      colors.push(hex(data[k], data[k + 1], data[k + 2]))
    }
  return { width, height, offsets: Int32Array.from(offsets), colors }
}

// Centered on (x, y) like the brush shapes; cells off the grid are dropped.
export function stampStroke({ width, height, offsets, colors }: Stamp, x: number, y: number, gridSize: number): Stroke {
  const left = x - Math.floor((width - 1) / 2)
  const top = y - Math.floor((height - 1) / 2)
  const cells: Cell[] = []
  const color: string[] = []
  for (let k = 0; k < offsets.length; k += 2) {
    const cx = left + offsets[k]
    const cy = top + offsets[k + 1]
    if (cx < 0 || cy < 0 || cx >= gridSize || cy >= gridSize) continue
    cells.push([cx, cy])
    color.push(colors[k / 2])
  }
  return { cells, color }
}
