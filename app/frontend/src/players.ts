import { avatarUrl, type Profile } from './discord'
import type { Pixel } from './tiles'

// Someone seen drawing since this page opened: `count` pixels, the last one at `lastAt`.
export type Player = { id: string; name: string; count: number; lastAt?: string }

// Old pixel docs may lack the author id: the name is the best key left.
export const playerId = (p: Pixel) => p.authorId ?? `name:${p.author}`

// Newest draw first; players without one (the user before drawing) go last.
const byLastDraw = (a: Player, b: Player) => (b.lastAt ?? '').localeCompare(a.lastAt ?? '')

export function recordDraws(players: Player[], draws: Pixel[]): Player[] {
  const byId = new Map(players.map((p) => [p.id, p]))
  for (const d of draws) {
    const id = playerId(d)
    const prev = byId.get(id)
    const lastAt = !prev?.lastAt || (d.updatedAt ?? '') > prev.lastAt ? d.updatedAt : prev.lastAt
    byId.set(id, { id, name: d.author, count: (prev?.count ?? 0) + 1, lastAt })
  }
  return [...byId.values()].sort(byLastDraw)
}

// The logged-in user is always listed, under their Discord name.
export function withSelf(players: Player[], profile: Profile | null): Player[] {
  if (!profile) return players
  const self = players.find((p) => p.id === profile.id)
  if (!self) return [...players, { id: profile.id, name: profile.username, count: 0 }]
  return players.map((p) => (p === self ? { ...p, name: profile.username } : p))
}

export function playerAvatar(id: string, profile: Profile | null) {
  if (profile?.id === id) return profile.avatarUrl
  return /^\d+$/.test(id) ? avatarUrl({ id }) : null
}
