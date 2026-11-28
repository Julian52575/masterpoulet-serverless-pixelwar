import { useEffect, useState } from 'react'
import type { Profile } from './discord'
import { Avatar } from './DiscordPanel'
import { clock, formatCountdown, isLimited, remainingAt, type Quota } from './quota'

const frame = (cb: () => void) =>
  typeof requestAnimationFrame === 'function' ? requestAnimationFrame(cb) : window.setTimeout(cb, 16)
const cancelFrame = (id: number) =>
  typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame(id) : window.clearTimeout(id)

// Stands in for the hidden Discord panel: avatar, pixels left, and the time until the quota refills.
// The window starts at the first draw, not when the quota runs out, so the countdown always shows.
// While following a player (`target`), it shows their picture with a target mark under it.
export function StatsButton({
  profile,
  quota,
  onOpen,
  target = null,
}: {
  profile: Profile | null
  quota: Quota | null
  onOpen: () => void
  target?: { name: string; avatarUrl: string | null } | null
}) {
  const [now, setNow] = useState(clock)
  const limited = isLimited(quota, now)
  const counting = Boolean(quota && now < quota.resetAt)

  // Ticks every frame while the window runs, and once past its end to show the refilled quota.
  useEffect(() => {
    if (!quota) return
    let raf = 0
    const tick = () => {
      const t = clock()
      setNow(t)
      if (t < quota.resetAt) raf = frame(tick)
    }
    raf = frame(tick)
    return () => cancelFrame(raf)
  }, [quota])

  const left = remainingAt(quota, now)
  return (
    <button type="button" className={limited ? 'stats limited' : 'stats'} aria-label="Show Discord panel" onClick={onOpen}>
      {target ? (
        <span className="stats-target">
          <Avatar profile={target.avatarUrl ? { id: '', username: target.name, avatarUrl: target.avatarUrl } : null} size={40} />
          <span className="target-mark" role="img" aria-label={`Targeting ${target.name}`}>
            ⌖
          </span>
        </span>
      ) : (
        <Avatar profile={profile} size={40} />
      )}
      <span className="stats-text">
        <span className="stats-left" aria-label="Pixels left">
          {left}
          <span className="stats-limit">/{quota?.limit ?? left} px</span>
        </span>
        {counting && (
          <output className="stats-countdown" aria-label="Quota reset countdown">
            {formatCountdown(quota!.resetAt - now)}
          </output>
        )}
      </span>
    </button>
  )
}
