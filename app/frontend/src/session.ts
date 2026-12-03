import type { Draw } from './DrawFeed'
import type { Player } from './players'

// Per tab, like the token: a refresh keeps what this tab received, a new tab starts empty.
export const DRAWS_KEY = 'pixelwar_draws'
export const PLAYERS_KEY = 'pixelwar_players'

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isOptStr = (v: unknown) => v === undefined || typeof v === 'string'

export const isDraw = (v: unknown): v is Draw =>
  isRecord(v) &&
  isNum(v.x) &&
  isNum(v.y) &&
  isNum(v.key) &&
  typeof v.color === 'string' &&
  typeof v.author === 'string' &&
  isOptStr(v.authorId) &&
  isOptStr(v.updatedAt)

export const isPlayer = (v: unknown): v is Player =>
  isRecord(v) && typeof v.id === 'string' && typeof v.name === 'string' && isNum(v.count) && isOptStr(v.lastAt)

// Anything unreadable (blocked storage, old or hand-edited data) counts as nothing stored.
export function loadList<T>(key: string, isItem: (v: unknown) => v is T, max: number): T[] {
  try {
    const parsed: unknown = JSON.parse(sessionStorage.getItem(key) ?? '[]')
    return Array.isArray(parsed) ? parsed.filter(isItem).slice(0, max) : []
  } catch {
    return []
  }
}

export function saveList(key: string, items: unknown[]) {
  try {
    sessionStorage.setItem(key, JSON.stringify(items))
  } catch {
    // Storage full or blocked: the list just lasts for this page.
  }
}
