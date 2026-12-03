// `resetAt` is on the performance.now() clock: monotonic, sub-millisecond, and immune to wall-clock changes.
export type Quota = { limit: number; remaining: number; resetAt: number }

// Shown until `GET /api/quota` or a draw reply tells the user's own limit.
export const DEFAULT_LIMIT = 20

// How often the quota is read again, so an admin's `/admin ratelimit` shows up without a draw.
export const QUOTA_POLL_MS = 15_000

export const clock = () => performance.now()

const isCount = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0

// Reads the quota from a 202 or 429 reply; null when the backend predates these fields.
export function quotaFromReply(
  status: number,
  body: { accepted?: unknown; limit?: unknown; remaining?: unknown; reset_in_ms?: unknown; retry_after?: unknown } | null,
  at: number,
): Quota | null {
  if (!body || !isCount(body.limit)) return null
  const resetIn = isCount(body.reset_in_ms) ? body.reset_in_ms : isCount(body.retry_after) ? body.retry_after * 1000 : null
  if (resetIn === null) return null
  if (status === 429) return { limit: body.limit, remaining: 0, resetAt: at + resetIn }
  if (status === 202 && isCount(body.remaining)) return { limit: body.limit, remaining: body.remaining, resetAt: at + resetIn }
  return null
}

// Reads a `GET /api/quota` reply. Nothing used yet means no window to count down: the backend's
// windows are whole minutes, but the stats only show one once the user has drawn in it.
export function quotaFromRead(body: { limit?: unknown; remaining?: unknown; reset_in_ms?: unknown } | null, at: number): Quota | null {
  if (!body || !isCount(body.limit) || !isCount(body.remaining) || !isCount(body.reset_in_ms)) return null
  const resetAt = body.remaining >= body.limit ? at : at + body.reset_in_ms
  return { limit: body.limit, remaining: body.remaining, resetAt }
}

// A new minute window starts with the full limit.
export function remainingAt(q: Quota | null, at: number) {
  if (!q) return DEFAULT_LIMIT
  return at >= q.resetAt ? q.limit : q.remaining
}

export const isLimited = (q: Quota | null, at: number) => Boolean(q && q.remaining === 0 && at < q.resetAt)

const pad = (n: number, width: number) => String(n).padStart(width, '0')

// ss:mmm:µµµ
export function formatCountdown(ms: number) {
  const us = Math.max(0, Math.floor(ms * 1000))
  return `${pad(Math.floor(us / 1_000_000), 2)}:${pad(Math.floor(us / 1000) % 1000, 3)}:${pad(us % 1000, 3)}`
}
