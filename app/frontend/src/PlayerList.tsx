import type { Profile } from './discord'
import { formatTime } from './DrawFeed'
import { playerAvatar, type Player } from './players'

export function PlayerList({
  players,
  profile,
  targetId,
  onTarget,
}: {
  players: Player[]
  profile: Profile | null
  targetId: string | null
  onTarget: (id: string | null) => void
}) {
  if (!players.length) return <p className="muted feed-empty">Players who draw in view show up here.</p>
  return (
    <ol className="feed" aria-label="Active players">
      {players.map((p) => {
        const src = playerAvatar(p.id, profile)
        const targeted = p.id === targetId
        return (
          <li key={p.id} className={targeted ? 'feed-item targeted' : 'feed-item'}>
            {src ? (
              <img className="avatar" src={src} alt="" width={32} height={32} />
            ) : (
              <span className="avatar avatar-empty" style={{ width: 32, height: 32 }} aria-hidden="true">
                ?
              </span>
            )}
            <div className="feed-text">
              <div className="feed-author">
                {p.name}
                {p.id === profile?.id && <span className="muted"> (you)</span>}
              </div>
              <div className="muted">
                {p.count} px{p.lastAt ? ` · ${formatTime(p.lastAt)}` : ''}
              </div>
            </div>
            <button
              type="button"
              className="target-btn"
              aria-label={`Target ${p.name}`}
              aria-pressed={targeted}
              title={targeted ? 'Stop following' : 'Follow their draws'}
              onClick={() => onTarget(targeted ? null : p.id)}
            >
              ⌖
            </button>
          </li>
        )
      })}
    </ol>
  )
}
