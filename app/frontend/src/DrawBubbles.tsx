import { useEffect, useRef, useState } from 'react'
import type { Profile } from './discord'
import { authorAvatar, formatTime, type Draw } from './DrawFeed'

export const BUBBLE_MS = 4000
// A brush stroke arrives as a burst of draws; only the newest few get a bubble.
export const MAX_BUBBLES = 12

/** Pops a rising bubble for each draw received while `active`; draws from before stay quiet. */
export function DrawBubbles({ draws, profile, active }: { draws: Draw[]; profile: Profile | null; active: boolean }) {
  const [bubbles, setBubbles] = useState<Draw[]>([])
  const lastKey = useRef(draws[0]?.key ?? 0)
  const timers = useRef(new Set<number>())

  useEffect(() => {
    const newest = draws[0]?.key ?? 0
    const fresh = draws.filter((d) => d.key > lastKey.current)
    lastKey.current = Math.max(lastKey.current, newest)
    if (!active || !fresh.length) return
    const shown = fresh.slice(0, MAX_BUBBLES)
    setBubbles((prev) => [...shown, ...prev].slice(0, MAX_BUBBLES))
    const keys = new Set(shown.map((d) => d.key))
    const timer = window.setTimeout(() => {
      timers.current.delete(timer)
      setBubbles((prev) => prev.filter((b) => !keys.has(b.key)))
    }, BUBBLE_MS)
    timers.current.add(timer)
  }, [draws, active])

  useEffect(() => {
    if (!active) setBubbles([])
  }, [active])

  useEffect(() => {
    const pending = timers.current
    return () => pending.forEach((t) => window.clearTimeout(t))
  }, [])

  if (!bubbles.length) return null
  return (
    <ol className="bubbles" aria-label="New draws" aria-live="polite">
      {bubbles.map((d) => {
        const src = authorAvatar(d, profile)
        return (
          <li key={d.key} className="bubble" style={{ animationDuration: `${BUBBLE_MS}ms` }}>
            {src ? (
              <img className="avatar" src={src} alt="" width={28} height={28} />
            ) : (
              <span className="avatar avatar-empty" style={{ width: 28, height: 28 }} aria-hidden="true">
                ?
              </span>
            )}
            <span className="bubble-author">{d.author}</span>
            <span className="feed-swatch bubble-swatch" style={{ background: d.color }} title={d.color} />
            <span className="muted bubble-pos">
              ({d.x}, {d.y})
            </span>
            {d.updatedAt && (
              <time className="muted bubble-time" dateTime={d.updatedAt}>
                {formatTime(d.updatedAt)}
              </time>
            )}
          </li>
        )
      })}
    </ol>
  )
}
