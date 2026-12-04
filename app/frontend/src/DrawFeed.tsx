import { avatarUrl, type Profile } from './discord'
import type { Pixel } from './tiles'

export type Draw = Pixel & { key: number }

// Kept across refreshes: 999 draws are about 160 KB of the ~5 MB session storage.
export const MAX_DRAWS = 999

export const formatTime = (iso?: string) => (iso ? new Date(iso).toLocaleTimeString() : '')

// TODO: Store the author's avatar hash on pixel docs (draw-pixel): until then, other users get
// Discord's default avatar for their id.
export function authorAvatar(draw: Draw, profile: Profile | null) {
  if (!draw.authorId || !/^\d+$/.test(draw.authorId)) return null
  if (profile?.id === draw.authorId) return profile.avatarUrl
  return avatarUrl({ id: draw.authorId })
}

export function DrawFeed({ draws, profile }: { draws: Draw[]; profile: Profile | null }) {
  if (!draws.length) return <p className="muted feed-empty">Pixels drawn in view show up here as they arrive.</p>
  return (
    <ol className="feed" aria-label="Received draws">
      {draws.map((d) => {
        const src = authorAvatar(d, profile)
        return (
          <li key={d.key} className="feed-item">
            {src ? (
              <img className="avatar" src={src} alt="" width={32} height={32} />
            ) : (
              <span className="avatar avatar-empty" style={{ width: 32, height: 32 }} aria-hidden="true">
                ?
              </span>
            )}
            <div className="feed-text">
              <div className="feed-author">{d.author}</div>
              <div className="muted">
                ({d.x}, {d.y}) · {formatTime(d.updatedAt)}
              </div>
            </div>
            <span className="feed-swatch" style={{ background: d.color }} title={d.color} />
          </li>
        )
      })}
    </ol>
  )
}
