import { useEffect, useState, type CSSProperties } from 'react'
import type { Profile } from './discord'
import { Avatar } from './DiscordPanel'
import { clock, formatCountdown, isLimited, remainingAt, type Quota } from './quota'

const frame = (cb: () => void) =>
  typeof requestAnimationFrame === 'function' ? requestAnimationFrame(cb) : window.setTimeout(cb, 16)
const cancelFrame = (id: number) =>
  typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame(id) : window.clearTimeout(id)

// Seconds per heartbeat: slow with a long wait left, quickening to 4 beats a second near the reset.
export const beatPeriod = (msLeft: number) => Math.min(1.5, Math.max(0.25, 0.25 + (msLeft / 1000) * 0.04))

// Ring strength over one beat (phase in turns): a quick swell, then rest for the second half.
export const beatLevel = (phase: number) => Math.max(0, Math.sin(2 * Math.PI * (phase % 1))) ** 2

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
  // The period changes every frame, so the phase is summed frame by frame: a CSS animation would jump.
  const [phase, setPhase] = useState(0)
  const limited = isLimited(quota, now)
  const counting = Boolean(quota && now < quota.resetAt)

  // Ticks every frame while the window runs, and once past its end to show the refilled quota.
  useEffect(() => {
    if (!quota) return
    let raf = 0
    let last = clock()
    const tick = () => {
      const t = clock()
      // Worked out now: the updater runs later, once `last` has moved on.
      const step = (t - last) / 1000 / beatPeriod(quota.resetAt - t)
      if (isLimited(quota, t)) setPhase((p) => p + step)
      last = t
      setNow(t)
      if (t < quota.resetAt) raf = frame(tick)
    }
    raf = frame(tick)
    return () => cancelFrame(raf)
  }, [quota])

  const left = remainingAt(quota, now)
  return (
    <button
      type="button"
      className={limited ? 'stats limited' : 'stats'}
      style={limited ? ({ '--beat': beatLevel(phase).toFixed(3) } as CSSProperties) : undefined}
      aria-label="Show Discord panel"
      onClick={onOpen}
    >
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
