import { describe, expect, it } from 'vitest'
import { DEFAULT_LIMIT, formatCountdown, isLimited, quotaFromRead, quotaFromReply, remainingAt } from './quota'

describe('quota', () => {
  it('reads a 202 reply relative to when it arrived', () => {
    expect(quotaFromReply(202, { accepted: 1, limit: 20, remaining: 19, reset_in_ms: 30000 }, 1000)).toEqual({
      limit: 20,
      remaining: 19,
      resetAt: 31000,
    })
  })

  it('reads a 429 reply as nothing left, falling back to retry_after', () => {
    expect(quotaFromReply(429, { limit: 20, retry_after: 42 }, 0)).toEqual({ limit: 20, remaining: 0, resetAt: 42000 })
    expect(quotaFromReply(429, { limit: 20, retry_after: 42, reset_in_ms: 41250 }, 0)?.resetAt).toBe(41250)
  })

  it('ignores replies from a backend without the quota fields', () => {
    expect(quotaFromReply(202, { accepted: 1 }, 0)).toBeNull()
    expect(quotaFromReply(202, null, 0)).toBeNull()
  })

  it('reads a quota read, with no window while nothing is used', () => {
    expect(quotaFromRead({ limit: 100, remaining: 60, reset_in_ms: 30000 }, 1000)).toEqual({ limit: 100, remaining: 60, resetAt: 31000 })
    const fresh = quotaFromRead({ limit: 100, remaining: 100, reset_in_ms: 30000 }, 1000)!
    expect(fresh.resetAt).toBe(1000)
    expect(remainingAt(fresh, 1000)).toBe(100)
    expect(quotaFromRead({ limit: 100 }, 0)).toBeNull()
    expect(quotaFromRead(null, 0)).toBeNull()
  })

  it('refills when the window ends', () => {
    const q = { limit: 20, remaining: 0, resetAt: 5000 }
    expect(remainingAt(null, 0)).toBe(DEFAULT_LIMIT)
    expect(remainingAt(q, 4999)).toBe(0)
    expect(isLimited(q, 4999)).toBe(true)
    expect(remainingAt(q, 5000)).toBe(20)
    expect(isLimited(q, 5000)).toBe(false)
  })

  it('formats the countdown as ss:mmm:µµµ', () => {
    expect(formatCountdown(42317.25)).toBe('42:317:250')
    expect(formatCountdown(5.001)).toBe('00:005:001')
    expect(formatCountdown(-3)).toBe('00:000:000')
  })
})
