import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type PointerEvent, type WheelEvent } from 'react'
import {
  collection,
  doc,
  documentId,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  startAfter,
  where,
  type DocumentData,
  type Firestore,
  type QueryConstraint,
  type QueryDocumentSnapshot,
} from 'firebase/firestore'
import { db as defaultDb, firestoreSwitch } from './firebase'
import { liveStrips, stripKey, STRIPS_PER_TILE } from './strips'
import { TileCache, type Pixel, type View } from './tiles'

type Config = { size: number; tile: number; maxBrush: number; palette: Record<string, string> }
type Info = { x: number; y: number; pixel?: Pixel }
type Mode = 'draw' | 'inspect'

// Empty = same origin (compose/dev); set to the API Gateway URL for the Hosting build.
const DEFAULT_API_BASE = import.meta.env.VITE_API_BASE ?? ''
// Dev servers only: lets the local frontend target another gateway, e.g. prod.
const API_BASE_EDITABLE = import.meta.env.DEV
const API_BASE_KEY = 'pixelwar_api_base'
const TOKEN_COMMAND = "sessionStorage.getItem('pixelwar_token')"
const normalizeBase = (base: string) => base.trim().replace(/\/+$/, '')

function storedApiBase() {
  if (!API_BASE_EDITABLE) return DEFAULT_API_BASE
  try {
    return localStorage.getItem(API_BASE_KEY) ?? DEFAULT_API_BASE
  } catch {
    return DEFAULT_API_BASE
  }
}
const BYPASS_DISCORD = import.meta.env.VITE_BYPASS_DISCORD === 'true'
const MIN_SCALE = 1
const MAX_SCALE = 64
const DEFAULT_CONFIG: Config = {
  size: 10000,
  tile: 256,
  maxBrush: 16,
  palette: {
    black: '#000000',
    white: '#ffffff',
    red: '#e50000',
    orange: '#ff9900',
    yellow: '#ffe600',
    green: '#02be01',
    blue: '#0083c7',
    purple: '#820080',
  },
}

// Firestore refuses a live query above 10000 docs, and the web SDK serves getDocs through a listener too.
const PAGE_LIMIT = 10000
const STRIP_QUERY_LIMIT = 8192
const STRIP_UNSUB_DELAY_MS = 2000
const RETRY_DELAY_MS = 5000

const toPixel = (d: DocumentData): Pixel => ({
  x: d.x,
  y: d.y,
  color: d.color,
  author: d.author_name ?? d.author ?? 'anonymous',
  updatedAt: d.updated_at?.toDate ? d.updated_at.toDate().toISOString() : d.updated_at,
})

// A full tile (65536 pixels) takes several pages; a sparse one takes a single query.
async function loadTile(db: Firestore, tile: string) {
  const pixels: Pixel[] = []
  let after: QueryDocumentSnapshot | undefined
  for (;;) {
    const constraints: QueryConstraint[] = [where('tile', '==', tile), orderBy(documentId()), limit(PAGE_LIMIT)]
    if (after) constraints.push(startAfter(after))
    const snap = await getDocs(query(collection(db, 'pixels'), ...constraints))
    for (const d of snap.docs) pixels.push(toPixel(d.data()))
    if (snap.docs.length < PAGE_LIMIT) return pixels
    after = snap.docs[snap.docs.length - 1]
  }
}

const nextFrame = (cb: () => void) =>
  typeof requestAnimationFrame === 'function' ? requestAnimationFrame(cb) : window.setTimeout(cb, 16)

const DRAW_ERRORS: Record<number, string> = {
  401: 'Session expired: please log in again',
  423: 'Drawing is paused',
  429: 'Slow down: rate limited',
  503: 'Discord temporarily unavailable, please retry',
}

// Keeps the grid on screen: no panning past its edges.
function clampView(v: View, width: number, height: number, size: number): View {
  const maxX = Math.max(0, size - width / v.scale)
  const maxY = Math.max(0, size - height / v.scale)
  return { ...v, x: Math.min(maxX, Math.max(0, v.x)), y: Math.min(maxY, Math.max(0, v.y)) }
}

export default function App({
  db = defaultDb,
  firestore = firestoreSwitch,
}: {
  db?: Firestore
  firestore?: typeof firestoreSwitch
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const config = DEFAULT_CONFIG
  const cache = useMemo(() => new TileCache(config.tile, config.size), [config.tile, config.size])
  const cacheRef = useRef(cache)
  const [view, setView] = useState<View>({ x: 0, y: 0, scale: 8 })
  const viewRef = useRef(view)
  const [dims, setDims] = useState({ width: 0, height: 0 })
  const frame = useRef(0)
  const pointer = useRef<{ sx: number; sy: number; moved: boolean } | null>(null)

  const [mode, setMode] = useState<Mode>('draw')
  const [color, setColor] = useState(DEFAULT_CONFIG.palette.red)
  const [brush, setBrush] = useState(1)
  const [token, setToken] = useState<string | null>(null)
  const [apiBaseInput, setApiBaseInput] = useState(storedApiBase)
  const apiBase = normalizeBase(apiBaseInput)
  const [paused, setPaused] = useState(false)
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null)
  const [info, setInfo] = useState<Info | null>(null)
  const [error, setError] = useState('')
  const [tokenHint, setTokenHint] = useState(false)
  const [copied, setCopied] = useState(false)

  const lastClearedAt = useRef<number | null>(null)
  const stripSubs = useRef<Map<string, { unsub: () => void; timer?: number }>>(new Map())
  const failedUntil = useRef<Map<string, number>>(new Map())
  const [retryTick, setRetryTick] = useState(0)

  const render = useCallback(() => {
    frame.current = 0
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (canvas && ctx) cacheRef.current.draw(ctx, viewRef.current, canvas.width, canvas.height)
  }, [])

  // Bursts of deltas are coalesced into one repaint per frame.
  const schedule = useCallback(() => {
    if (!frame.current) frame.current = nextFrame(render)
  }, [render])

  // Handle OAuth fragment callback on mount and restore token from sessionStorage
  useEffect(() => {
    if (typeof window === 'undefined') return
    const hash = window.location.hash
    if (hash && hash.startsWith('#')) {
      const params = new URLSearchParams(hash.slice(1))
      const accessToken = params.get('access_token')
      const authError = params.get('auth_error')
      if (accessToken) {
        sessionStorage.setItem('pixelwar_token', accessToken)
        setToken(accessToken)
      } else if (authError) {
        setError(`Authentication error: ${authError}`)
      }
      window.history.replaceState(null, '', window.location.pathname + window.location.search)
    } else {
      const stored = sessionStorage.getItem('pixelwar_token')
      if (stored) setToken(stored)
    }
  }, [])

  // Listen to canvas state (paused, cleared_at)
  useEffect(() => {
    if (!db) return
    const unsub = onSnapshot(doc(db, 'state', 'canvas'), (snap) => {
      if (!snap.exists()) return
      const data = snap.data()
      setPaused(Boolean(data.paused))

      const cleared = data.cleared_at
      const clearedMs = cleared?.toMillis ? cleared.toMillis() : cleared ? new Date(cleared).getTime() : null
      if (clearedMs !== null && (lastClearedAt.current === null || clearedMs > lastClearedAt.current)) {
        lastClearedAt.current = clearedMs
        cacheRef.current.clear()
        setInfo(null)
        schedule()
      }
    })
    return () => unsub()
  }, [db, schedule])

  // Canvas resize listener
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const resize = () => {
      canvas.width = canvas.clientWidth
      canvas.height = canvas.clientHeight
      setDims({ width: canvas.width, height: canvas.height })
    }
    resize()
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [])

  useEffect(() => {
    cacheRef.current = cache
    schedule()
  }, [cache, schedule])

  const dropSub = useCallback((key: string) => {
    const sub = stripSubs.current.get(key)
    if (!sub) return
    window.clearTimeout(sub.timer)
    sub.unsub()
    stripSubs.current.delete(key)
  }, [])

  // Failed queries wait before retrying, instead of retrying on every pan.
  const retryLater = useCallback((key: string) => {
    failedUntil.current.set(key, Date.now() + RETRY_DELAY_MS)
    window.setTimeout(() => setRetryTick((t) => t + 1), RETRY_DELAY_MS)
  }, [])

  // Tiles are loaded once when they come on camera; only the strips picked by liveStrips stay live.
  useEffect(() => {
    viewRef.current = view
    if (!db) return
    const tiles = cache.visible(view, dims.width, dims.height)
    const wanted = liveStrips(tiles, view, dims.width, dims.height, config.tile)
    const wantedKeys = new Set(wanted.map((s) => s.key))
    const now = Date.now()
    const blocked = (key: string) => (failedUntil.current.get(key) ?? 0) > now

    for (const [tx, ty] of tiles) {
      const key = `${tx}_${ty}`
      if (cache.has(tx, ty) || blocked(key)) continue
      const gen = cache.open(tx, ty)
      const strips = Array.from({ length: STRIPS_PER_TILE }, (_, s) => stripKey(tx, ty, s))
      // A listener sends its full result only once, so this tile's listeners are restarted to refill it.
      strips.forEach(dropSub)
      if (strips.every((k) => wantedKeys.has(k) && !blocked(k))) continue
      loadTile(db, key)
        .then((pixels) => {
          cache.fill(tx, ty, gen, pixels)
          schedule()
        })
        .catch((err) => {
          console.error(`tile ${key} load failed: ${err.code} ${err.message}`)
          cache.drop(tx, ty, gen)
          retryLater(key)
        })
    }

    for (const s of wanted) {
      const sub = stripSubs.current.get(s.key)
      if (sub) {
        window.clearTimeout(sub.timer)
        sub.timer = undefined
        continue
      }
      if (blocked(s.key)) continue
      const q = query(
        collection(db, 'pixels'),
        where('tile', '==', s.tile),
        where('x', '>=', s.x0),
        where('x', '<', s.x1),
        limit(STRIP_QUERY_LIMIT),
      )
      const unsub = onSnapshot(
        q,
        (snap) => {
          for (const change of snap.docChanges()) {
            if (change.type !== 'removed') cacheRef.current.apply(toPixel(change.doc.data()))
          }
          schedule()
        },
        (err) => {
          console.error(`strip ${s.key} listener failed: ${err.code} ${err.message}`)
          dropSub(s.key)
          retryLater(s.key)
          // The tile may have counted on this strip to fill it: reload it with a one-shot query.
          const t = config.tile
          cacheRef.current.invalidate({ x0: s.tx * t, y0: s.ty * t, x1: (s.tx + 1) * t, y1: (s.ty + 1) * t })
          setRetryTick((n) => n + 1)
        },
      )
      stripSubs.current.set(s.key, { unsub })
    }

    // The delay spares a full re-read when a zoom wobbles around a threshold.
    for (const [key, sub] of stripSubs.current) {
      if (!wantedKeys.has(key) && sub.timer === undefined) {
        sub.timer = window.setTimeout(() => dropSub(key), STRIP_UNSUB_DELAY_MS)
      }
    }
    cache.evict()
    schedule()
  }, [view, dims, cache, db, schedule, dropSub, retryLater, retryTick, config.tile])

  useEffect(() => {
    const subs = stripSubs.current
    return () => {
      for (const sub of subs.values()) {
        window.clearTimeout(sub.timer)
        sub.unsub()
      }
      subs.clear()
    }
  }, [])

  const toCell = (clientX: number, clientY: number) => {
    const r = canvasRef.current!.getBoundingClientRect()
    return {
      x: Math.floor((clientX - r.left) / view.scale + view.x),
      y: Math.floor((clientY - r.top) / view.scale + view.y),
    }
  }

  // Zooms around the cursor so the pixel under it stays put.
  const onWheel = (e: WheelEvent) => {
    const r = canvasRef.current!.getBoundingClientRect()
    const mx = e.clientX - r.left
    const my = e.clientY - r.top
    const factor = e.deltaY < 0 ? 1.25 : 0.8
    setView((v) => {
      const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, v.scale * factor))
      const next = { scale, x: mx / v.scale + v.x - mx / scale, y: my / v.scale + v.y - my / scale }
      return clampView(next, dims.width, dims.height, config.size)
    })
  }

  const onPointerDown = (e: PointerEvent) => {
    e.currentTarget.setPointerCapture?.(e.pointerId)
    pointer.current = { sx: e.clientX, sy: e.clientY, moved: false }
  }

  const onPointerMove = (e: PointerEvent) => {
    const cell = toCell(e.clientX, e.clientY)
    setHover(cell.x >= 0 && cell.y >= 0 && cell.x < config.size && cell.y < config.size ? cell : null)
    const p = pointer.current
    if (!p) return
    const dx = e.clientX - p.sx
    const dy = e.clientY - p.sy
    if (Math.abs(dx) + Math.abs(dy) > 3) p.moved = true
    if (!p.moved) return
    p.sx = e.clientX
    p.sy = e.clientY
    setView((v) =>
      clampView({ ...v, x: v.x - dx / v.scale, y: v.y - dy / v.scale }, dims.width, dims.height, config.size),
    )
  }

  const inspect = async (x: number, y: number) => {
    if (!db) return
    try {
      const snap = await getDoc(doc(db, 'pixels', `${x}_${y}`))
      if (snap.exists()) {
        const d = snap.data()
        const updatedAt = d.updated_at?.toDate ? d.updated_at.toDate().toISOString() : d.updated_at
        setInfo({
          x,
          y,
          pixel: {
            x: d.x,
            y: d.y,
            color: d.color,
            author: d.author_name ?? (d.author ? `by <@${d.author}>` : 'unknown'),
            updatedAt,
          },
        })
      } else {
        setInfo({ x, y, pixel: cache.get(x, y) })
      }
    } catch {
      setInfo({ x, y, pixel: cache.get(x, y) })
    }
  }

  const paint = async (x: number, y: number) => {
    setError('')
    if (!token && !BYPASS_DISCORD) {
      setError('Please log in with Discord to draw')
      return
    }
    if (paused) {
      setError('Drawing is paused')
      return
    }

    try {
      const res = await fetch(`${apiBase}${brush > 1 ? '/api/brush' : '/api/pixels'}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(brush > 1 ? { x, y, color, size: brush } : { x, y, color }),
      })

      if (res.status === 401) {
        sessionStorage.removeItem('pixelwar_token')
        setToken(null)
      } else if (res.status === 423) {
        setPaused(true)
      }

      if (!res.ok) {
        const retryAfter = res.headers.get('Retry-After')
        const baseMsg = DRAW_ERRORS[res.status] ?? 'Could not draw'
        setError(res.status === 429 && retryAfter ? `${baseMsg} (retry in ${retryAfter}s)` : baseMsg)
      }
    } catch {
      setError('Could not reach backend')
    }
  }

  const onPointerUp = (e: PointerEvent) => {
    const p = pointer.current
    pointer.current = null
    if (!p || p.moved) return
    const { x, y } = toCell(e.clientX, e.clientY)
    if (x < 0 || y < 0 || x >= config.size || y >= config.size) return
    if (mode === 'inspect' || e.shiftKey) void inspect(x, y)
    else void paint(x, y)
  }

  // Dev only: a token copied from the deployed site, whose login redirects back there, not here.
  const applyPastedToken = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const pasted = String(new FormData(e.currentTarget).get('token') ?? '').trim()
    if (!pasted) return
    sessionStorage.setItem('pixelwar_token', pasted)
    setToken(pasted)
    setError('')
  }

  const copyTokenCommand = async () => {
    try {
      await navigator.clipboard.writeText(TOKEN_COMMAND)
      setCopied(true)
    } catch {
      // Clipboard denied (e.g. plain http on a LAN IP): the command stays selectable.
      setCopied(false)
    }
  }

  const logout = () => {
    sessionStorage.removeItem('pixelwar_token')
    setToken(null)
  }

  const formatDate = (iso?: string) => (iso ? new Date(iso).toLocaleString() : '')

  return (
    <main
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: '100vh',
        margin: 0,
        overflow: 'hidden',
        background:
          'radial-gradient(circle at 15% 20%, #7c5cff 0%, transparent 45%), radial-gradient(circle at 85% 30%, #00c2ff 0%, transparent 50%), radial-gradient(circle at 50% 90%, #ff6bb5 0%, transparent 55%), #2a2a3d',
      }}
    >
      <header
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 8,
          alignItems: 'center',
          padding: 8,
          background: 'rgba(255,255,255,0.75)',
          backdropFilter: 'blur(8px)',
        }}
      >
        <strong>serverless-pixelwar</strong>

        {API_BASE_EDITABLE && (
          <label>
            {'API '}
            <input
              aria-label="API gateway"
              type="url"
              placeholder="same origin"
              value={apiBaseInput}
              onChange={(e) => {
                setApiBaseInput(e.target.value)
                try {
                  localStorage.setItem(API_BASE_KEY, e.target.value)
                } catch {
                  // Storage blocked: the value just lasts for this page.
                }
              }}
              style={{ width: 260 }}
            />
          </label>
        )}

        {firestore.prodAvailable && (
          <label>
            <input
              type="checkbox"
              checked={firestore.target === 'prod'}
              onChange={(e) => firestore.setTarget(e.target.checked ? 'prod' : 'local')}
            />
            {' Prod Firestore'}
          </label>
        )}

        {token ? (
          <>
            <span style={{ fontSize: '0.9em', color: '#166534', fontWeight: 600 }}>Logged in</span>
            <button onClick={logout}>Logout</button>
          </>
        ) : (
          <a
            href={`${apiBase}/api/auth/login`}
            role="button"
            style={{
              padding: '4px 8px',
              background: '#5865F2',
              color: '#fff',
              borderRadius: 4,
              textDecoration: 'none',
              fontWeight: 600,
            }}
          >
            Login with Discord
          </a>
        )}

        {API_BASE_EDITABLE && !token && (
          <form onSubmit={applyPastedToken} style={{ position: 'relative', display: 'flex', gap: 4 }}>
            <input
              name="token"
              type="password"
              aria-label="Paste token"
              placeholder="paste token"
              autoComplete="off"
              style={{ width: 140 }}
            />
            <button type="submit">Use</button>
            <button
              type="button"
              aria-label="How to get a token"
              aria-expanded={tokenHint}
              onClick={() => {
                setTokenHint((v) => !v)
                setCopied(false)
              }}
            >
              ?
            </button>
            {tokenHint && (
              <div
                role="note"
                style={{
                  position: 'absolute',
                  top: 'calc(100% + 6px)',
                  left: 0,
                  zIndex: 1,
                  padding: 12,
                  width: 'max-content',
                  maxWidth: 'calc(100vw - 32px)',
                  background: '#fff',
                  borderRadius: 8,
                  boxShadow: '0 4px 16px rgba(0,0,0,0.25)',
                }}
              >
                <div>Log in on the deployed site, then run this in its DevTools console and paste the result:</div>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8 }}>
                  <code style={{ padding: '2px 6px', background: '#f1f1f4', borderRadius: 4, userSelect: 'all' }}>
                    {TOKEN_COMMAND}
                  </code>
                  <button type="button" onClick={() => void copyTokenCommand()}>
                    {copied ? 'Copied' : 'Copy'}
                  </button>
                </div>
              </div>
            )}
          </form>
        )}


        {(['draw', 'inspect'] as const).map((m) => (
          <button key={m} aria-pressed={mode === m} onClick={() => setMode(m)} style={{ fontWeight: mode === m ? 700 : 400 }}>
            {m === 'draw' ? 'Draw' : 'Inspect'}
          </button>
        ))}

        {Object.entries(config.palette).map(([name, c]) => (
          <button
            key={name}
            aria-label={`Color ${name}`}
            title={name}
            onClick={() => setColor(c)}
            style={{ background: c, width: 24, height: 24, border: c === color ? '3px solid #444' : '1px solid #ccc' }}
          />
        ))}

        <input aria-label="Custom color" type="color" value={color} onChange={(e) => setColor(e.target.value)} />

        <label>
          {'Brush '}
          <input
            type="number"
            min={1}
            max={config.maxBrush}
            value={brush}
            onChange={(e) => setBrush(Math.min(config.maxBrush, Math.max(1, Number(e.target.value) || 1)))}
            style={{ width: 56 }}
          />
        </label>

        {paused && (
          <output>
            <strong>Paused</strong>
          </output>
        )}

        <span>
          {hover ? `(${hover.x}, ${hover.y})` : '—'} x{view.scale.toFixed(1)}
        </span>

        {error && <span role="alert">{error}</span>}
      </header>

      {info && (
        <aside
          data-testid="info"
          style={{ position: 'absolute', right: 16, top: 72, padding: 12, background: '#fff', borderRadius: 8 }}
        >
          <div>
            Pixel ({info.x}, {info.y})
          </div>
          {info.pixel ? (
            <>
              <div>
                <span style={{ display: 'inline-block', width: 12, height: 12, background: info.pixel.color }} />{' '}
                {info.pixel.color}
              </div>
              <div>by {info.pixel.author}</div>
              <div>{formatDate(info.pixel.updatedAt)}</div>
            </>
          ) : (
            <div>Never painted</div>
          )}
          <button onClick={() => setInfo(null)}>Close</button>
        </aside>
      )}

      <canvas
        ref={canvasRef}
        style={{ flex: 1, width: '100%', minHeight: 0, cursor: mode === 'inspect' ? 'help' : 'crosshair', touchAction: 'none' }}
        onWheel={onWheel}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={() => setHover(null)}
      />
    </main>
  )
}
