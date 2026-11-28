import { useState, type FormEvent, type ReactNode } from 'react'
import type { Profile } from './discord'
import { DrawFeed, type Draw } from './DrawFeed'
import { PlayerList } from './PlayerList'
import type { Player } from './players'

const TOKEN_COMMAND = "sessionStorage.getItem('pixelwar_token')"

const TABS = ['profile', 'draws', 'players'] as const

export type DevOptions = {
  apiBase?: { value: string; onChange: (value: string) => void }
  prodFirestore?: { checked: boolean; onChange: (checked: boolean) => void }
  pasteToken: boolean
}

export function DiscordPanel({
  loginHref,
  loggedIn,
  profile,
  onLogout,
  onHide,
  onToken,
  draws,
  players,
  targetId,
  onTarget,
  dev,
}: {
  loginHref: string
  loggedIn: boolean
  profile: Profile | null
  onLogout: () => void
  onHide: () => void
  onToken: (token: string) => void
  draws: Draw[]
  players: Player[]
  targetId: string | null
  onTarget: (id: string | null) => void
  dev: DevOptions
}) {
  const [tab, setTab] = useState<(typeof TABS)[number]>('profile')
  const label = { profile: 'Profile', draws: `Draws${draws.length ? ` (${draws.length})` : ''}`, players: `Players${players.length ? ` (${players.length})` : ''}` }
  return (
    <aside className="panel discord" aria-label="Discord">
      <header className="discord-head">
        <strong className="brand">serverless-pixelwar</strong>
        {loggedIn && (
          <button type="button" className="icon-btn" aria-label="Hide Discord panel" onClick={onHide}>
            «
          </button>
        )}
      </header>

      <div className="tabs" role="tablist" aria-label="Discord views">
        {TABS.map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            className={tab === t ? 'tab active' : 'tab'}
            onClick={() => setTab(t)}
          >
            {label[t]}
          </button>
        ))}
      </div>

      {tab === 'draws' ? (
        <DrawFeed draws={draws} profile={profile} />
      ) : tab === 'players' ? (
        <PlayerList players={players} profile={profile} targetId={targetId} onTarget={onTarget} />
      ) : loggedIn ? (
        <section className="profile">
          <Avatar profile={profile} size={96} />
          <div className="username">{profile?.username ?? 'Discord user'}</div>
          <div className="status-ok">Logged in</div>
          <button type="button" onClick={onLogout}>
            Logout
          </button>
        </section>
      ) : (
        <section className="login">
          <p>Log in with Discord to place pixels. Anyone can watch the canvas.</p>
          <a className="discord-btn" href={loginHref} role="button">
            Login with Discord
          </a>
        </section>
      )}

      {(dev.apiBase || dev.prodFirestore || (dev.pasteToken && !loggedIn)) && (
        <DevSection>
          {dev.apiBase && (
            <label className="field">
              API
              <input
                aria-label="API gateway"
                type="url"
                placeholder="same origin"
                value={dev.apiBase.value}
                onChange={(e) => dev.apiBase!.onChange(e.target.value)}
              />
            </label>
          )}
          {dev.prodFirestore && (
            <label className="check">
              <input
                type="checkbox"
                checked={dev.prodFirestore.checked}
                onChange={(e) => dev.prodFirestore!.onChange(e.target.checked)}
              />
              Prod Firestore
            </label>
          )}
          {dev.pasteToken && !loggedIn && <PasteToken onToken={onToken} />}
        </DevSection>
      )}
    </aside>
  )
}

export function Avatar({ profile, size }: { profile: Profile | null; size: number }) {
  if (profile) return <img className="avatar" src={profile.avatarUrl} alt={profile.username} width={size} height={size} />
  return (
    <span className="avatar avatar-empty" style={{ width: size, height: size }} aria-hidden="true">
      ?
    </span>
  )
}

function DevSection({ children }: { children: ReactNode }) {
  return (
    <section className="dev">
      <div className="dev-title">Dev</div>
      {children}
    </section>
  )
}

// Dev only: a token copied from the deployed site, whose login redirects back there, not here.
function PasteToken({ onToken }: { onToken: (token: string) => void }) {
  const [hint, setHint] = useState(false)
  const [copied, setCopied] = useState(false)

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const pasted = String(new FormData(e.currentTarget).get('token') ?? '').trim()
    if (pasted) onToken(pasted)
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(TOKEN_COMMAND)
      setCopied(true)
    } catch {
      // Clipboard denied (e.g. plain http on a LAN IP): the command stays selectable.
      setCopied(false)
    }
  }

  return (
    <form onSubmit={submit} className="paste-token">
      <div className="row">
        <input name="token" type="password" aria-label="Paste token" placeholder="paste token" autoComplete="off" />
        <button type="submit">Use</button>
        <button
          type="button"
          aria-label="How to get a token"
          aria-expanded={hint}
          onClick={() => {
            setHint((v) => !v)
            setCopied(false)
          }}
        >
          ?
        </button>
      </div>
      {hint && (
        <div role="note" className="note">
          <div>Log in on the deployed site, then run this in its DevTools console and paste the result:</div>
          <div className="row">
            <code>{TOKEN_COMMAND}</code>
            <button type="button" onClick={() => void copy()}>
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
        </div>
      )}
    </form>
  )
}
