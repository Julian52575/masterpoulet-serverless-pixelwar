import type { View } from './tiles'

// Firestore caps a live query at 10000 docs, so a 256x256 tile is listened to as 8 strips of 32x256 = 8192.
export const STRIPS_PER_TILE = 8
// ~100 listeners per browser is Firestore's recommended ceiling.
export const MAX_LIVE_STRIPS = 96
// Beyond this many visible tiles nothing is live: the canvas is shown from memory.
export const MAX_LIVE_TILES = 16

export type Strip = { key: string; tile: string; tx: number; ty: number; x0: number; x1: number }

export const stripKey = (tx: number, ty: number, s: number) => `${tx}_${ty}_${s}`

// Picks the strips of the visible tiles closest to the view's center.
export function liveStrips(tiles: [number, number][], view: View, width: number, height: number, tileSize: number) {
  if (tiles.length > MAX_LIVE_TILES) return []
  const w = tileSize / STRIPS_PER_TILE
  const cx = view.x + width / view.scale / 2
  const cy = view.y + height / view.scale / 2
  const strips: (Strip & { dist: number })[] = []
  for (const [tx, ty] of tiles) {
    const y0 = ty * tileSize
    const dy = Math.max(y0 - cy, 0, cy - (y0 + tileSize))
    for (let s = 0; s < STRIPS_PER_TILE; s++) {
      const x0 = tx * tileSize + s * w
      const dx = Math.max(x0 - cx, 0, cx - (x0 + w))
      strips.push({ key: stripKey(tx, ty, s), tile: `${tx}_${ty}`, tx, ty, x0, x1: x0 + w, dist: dx * dx + dy * dy })
    }
  }
  strips.sort((a, b) => a.dist - b.dist)
  return strips.slice(0, MAX_LIVE_STRIPS).map(({ dist: _dist, ...strip }): Strip => strip)
}
