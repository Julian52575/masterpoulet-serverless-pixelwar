import { useEffect, useState } from 'react'
import type { Profile } from './discord'
import { Avatar } from './DiscordPanel'
import { clock, formatCountdown, isLimited, remainingAt, type Quota } from './quota'

const frame = (cb: () => void) =>
  typeof requestAnimationFrame === 'function' ? requestAnimationFrame(cb) : window.setTimeout(cb, 16)
const cancelFrame = (id: number) =>
  typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame(id) : window.clearTimeout(id)

// Stands in for the hidden Discord panel: avatar, pixels left this minute, and a countdown while rate limited.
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

  // Ticks every frame only while a countdown runs, then once more to show the refilled quota.
  useEffect(() => {
    if (!quota || clock() >= quota.resetAt) return
    let raf = 0
    let timer = 0
    const tick = () => {
      const t = clock()
      setNow(t)
      if (t < quota.resetAt && quota.remaining === 0) raf = frame(tick)
    }
    if (quota.remaining === 0) raf = frame(tick)
    else timer = window.setTimeout(tick, quota.resetAt - clock())
    return () => {
      cancelFrame(raf)
      window.clearTimeout(timer)
    }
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
        {limited && (
          <output className="stats-countdown" aria-label="Rate limit countdown">
            {formatCountdown(quota!.resetAt - now)}
          </output>
        )}
      </span>
    </button>
  )
}
