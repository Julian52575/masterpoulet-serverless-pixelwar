import type { View } from './tiles'

export const VIEW_KEY = 'pixelwar_view'

export function loadView(minScale: number, maxScale: number): View | null {
  try {
    const raw = localStorage.getItem(VIEW_KEY)
    if (!raw) return null
    const v = JSON.parse(raw) as Partial<View>
    if (![v.x, v.y, v.scale].every((n) => typeof n === 'number' && Number.isFinite(n))) return null
    const scale = Math.min(maxScale, Math.max(minScale, v.scale as number))
    return { x: v.x as number, y: v.y as number, scale }
  } catch {
    return null
  }
}

export function saveView(view: View) {
  try {
    localStorage.setItem(VIEW_KEY, JSON.stringify(view))
  } catch {
    // Private mode or full storage: the view just is not remembered.
  }
}
