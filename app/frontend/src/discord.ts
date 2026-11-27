export type Profile = { id: string; username: string; avatarUrl: string }

const USERS_ME = 'https://discord.com/api/v10/users/@me'

export class ExpiredTokenError extends Error {}

// Users without a custom avatar get one of Discord's 6 defaults, picked from their id.
export function avatarUrl(user: { id: string; avatar?: string | null }) {
  if (user.avatar) return `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=128`
  return `https://cdn.discordapp.com/embed/avatars/${Number((BigInt(user.id) >> 22n) % 6n)}.png`
}

// The session token is the Discord access token (identify scope), so the browser can ask Discord directly.
export async function fetchProfile(token: string, fetchImpl: typeof fetch = fetch): Promise<Profile | null> {
  const res = await fetchImpl(USERS_ME, { headers: { Authorization: `Bearer ${token}` } })
  if (res.status === 401) throw new ExpiredTokenError()
  if (!res.ok) return null
  const user = await res.json()
  if (typeof user?.id !== 'string' || !/^\d+$/.test(user.id)) return null
  return { id: user.id, username: user.global_name ?? user.username ?? 'unknown', avatarUrl: avatarUrl(user) }
}
