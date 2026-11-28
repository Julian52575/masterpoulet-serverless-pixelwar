import { useRef, type PointerEvent, type ReactNode, type RefObject } from 'react'
import { collection, documentId, getDocs, query, where, type Firestore } from 'firebase/firestore'
import type { View } from './tiles'

export const MINIMAP_PX = 160
// Firestore caps an `in` filter at 30 values.
const IN_LIMIT = 30

/** Pixel (0, 0) of every tile: the doc ids to fetch, keyed by tile. */
export function cornerIds(gridSize: number, tileSize: number) {
  const n = Math.ceil(gridSize / tileSize)
  const out: { tile: string; id: string }[] = []
  for (let ty = 0; ty < n; ty++) for (let tx = 0; tx < n; tx++) out.push({ tile: `${tx},${ty}`, id: `${tx * tileSize}_${ty * tileSize}` })
  return out
}

/** Colors of the painted tile corners, keyed `tx,ty`; unpainted corners are left out. */
export async function loadCorners(db: Firestore, gridSize: number, tileSize: number) {
  const ids = cornerIds(gridSize, tileSize)
  const byId = new Map(ids.map((c) => [c.id, c.tile]))
  const batches: string[][] = []
  for (let i = 0; i < ids.length; i += IN_LIMIT) batches.push(ids.slice(i, i + IN_LIMIT).map((c) => c.id))
  const snaps = await Promise.all(batches.map((b) => getDocs(query(collection(db, 'pixels'), where(documentId(), 'in', b)))))
  const colors = new Map<string, string>()
  for (const snap of snaps) {
    for (const d of snap.docs) {
      const tile = byId.get(d.id)
      const color = d.data().color
      if (tile && typeof color === 'string') colors.set(tile, color)
    }
  }
  return colors
}

/** One square per tile; the element's background stands in for unpainted corners. */
export function drawMinimap(
  ctx: CanvasRenderingContext2D,
  gridSize: number,
  tileSize: number,
  colorAt: (tx: number, ty: number) => string | undefined,
) {
  const n = Math.ceil(gridSize / tileSize)
  const cell = MINIMAP_PX / n
  ctx.clearRect(0, 0, MINIMAP_PX, MINIMAP_PX)
  for (let ty = 0; ty < n; ty++) {
    for (let tx = 0; tx < n; tx++) {
      const color = colorAt(tx, ty)
      if (!color) continue
      ctx.fillStyle = color
      ctx.fillRect(Math.floor(tx * cell), Math.floor(ty * cell), Math.ceil(cell), Math.ceil(cell))
    }
  }
}

type Props = {
  canvasRef: RefObject<HTMLCanvasElement | null>
  view: View
  width: number
  height: number
  gridSize: number
  /** Never-painted tiles show the page instead of white. */
  transparent?: boolean
  /** Moves the view so its center lands on this cell. */
  onCenter: (x: number, y: number) => void
  children?: ReactNode
}

export function Minimap({ canvasRef, view, width, height, gridSize, transparent, onCenter, children }: Props) {
  const dragging = useRef(false)
  const k = MINIMAP_PX / gridSize

  const center = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const size = r.width || MINIMAP_PX
    onCenter(((e.clientX - r.left) / size) * gridSize, ((e.clientY - r.top) / size) * gridSize)
  }

  return (
    <div className="corner">
      {children}
      <div
        className={transparent ? 'minimap transparent' : 'minimap'}
        role="slider"
        aria-label="Minimap"
        aria-valuetext={`View at (${Math.round(view.x)}, ${Math.round(view.y)})`}
        style={{ width: MINIMAP_PX, height: MINIMAP_PX }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture?.(e.pointerId)
          dragging.current = true
          center(e)
        }}
        onPointerMove={(e) => dragging.current && center(e)}
        onPointerUp={() => (dragging.current = false)}
        onPointerCancel={() => (dragging.current = false)}
      >
        <canvas ref={canvasRef} width={MINIMAP_PX} height={MINIMAP_PX} />
        <div
          className="minimap-view"
          style={{
            left: view.x * k,
            top: view.y * k,
            width: Math.max(2, (width / view.scale) * k),
            height: Math.max(2, (height / view.scale) * k),
          }}
        />
      </div>
    </div>
  )
}
