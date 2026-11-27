import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent, type WheelEvent } from 'react'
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
import { drawGridLines, TileCache, type Pixel, type View } from './tiles'
import { ExpiredTokenError, fetchProfile, type Profile } from './discord'
import { Avatar, DiscordPanel } from './DiscordPanel'
import { ToolPanel, type Info, type Mode } from './ToolPanel'

type Config = { size: number; tile: number; maxBrush: number; palette: Record<string, string> }

// Empty = same origin (compose/dev); set to the API Gateway URL for the Hosting build.
const DEFAULT_API_BASE = import.meta.env.VITE_API_BASE ?? ''
// Dev servers only: lets the local frontend target another gateway, e.g. prod.
const API_BASE_EDITABLE = import.meta.env.DEV
const API_BASE_KEY = 'pixelwar_api_base'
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
  const [grid, setGrid] = useState(true)
  const gridRef = useRef(grid)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [discordOpen, setDiscordOpen] = useState(true)

  const lastClearedAt = useRef<number | null>(null)
  const stripSubs = useRef<Map<string, { unsub: () => void; timer?: number }>>(new Map())
  const failedUntil = useRef<Map<string, number>>(new Map())
  const [retryTick, setRetryTick] = useState(0)

  const render = useCallback(() => {
    frame.current = 0
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    cacheRef.current.draw(ctx, viewRef.current, canvas.width, canvas.height)
    if (gridRef.current) drawGridLines(ctx, viewRef.current, canvas.width, canvas.height, cacheRef.current.gridSize)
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

  // The panel can only be hidden while logged in, so logging out brings it back.
  useEffect(() => {
    setProfile(null)
    if (!token) {
      setDiscordOpen(true)
      return
    }
    let live = true
    fetchProfile(token)
      .then((p) => {
        if (live) setProfile(p)
      })
      .catch((err) => {
        if (!live || !(err instanceof ExpiredTokenError)) return
        sessionStorage.removeItem('pixelwar_token')
        setToken(null)
        setError(DRAW_ERRORS[401])
      })
    return () => {
      live = false
    }
  }, [token])

  useEffect(() => {
    gridRef.current = grid
    schedule()
  }, [grid, schedule])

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
    // Starts the grid's corner just right of the Discord panel (a third of the width) instead of under it.
    if (canvas.width > 0) setView((v) => ({ ...v, x: -(canvas.width / 3 + 24) / v.scale, y: -24 / v.scale }))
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
      return { scale, x: mx / v.scale + v.x - mx / scale, y: my / v.scale + v.y - my / scale }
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
    // No clamping: the grid may be dragged anywhere, even fully off screen.
    setView((v) => ({ ...v, x: v.x - dx / v.scale, y: v.y - dy / v.scale }))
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
    if (mode === 'select' || e.shiftKey) {
      setMode('select')
      void inspect(x, y)
    } else void paint(x, y)
  }


  const applyToken = (pasted: string) => {
    sessionStorage.setItem('pixelwar_token', pasted)
    setToken(pasted)
    setError('')
  }

  const logout = () => {
    sessionStorage.removeItem('pixelwar_token')
    setToken(null)
  }

  const changeApiBase = (value: string) => {
    setApiBaseInput(value)
    try {
      localStorage.setItem(API_BASE_KEY, value)
    } catch {
      // Storage blocked: the value just lasts for this page.
    }
  }

  return (
    <main className="app">
      <div className="backdrop" aria-hidden="true" />

      <canvas
        ref={canvasRef}
        className="stage"
        style={{ cursor: mode === 'select' ? 'help' : 'crosshair' }}
        onWheel={onWheel}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={() => setHover(null)}
      />

      {discordOpen || !token ? (
        <DiscordPanel
          loginHref={`${apiBase}/api/auth/login`}
          loggedIn={Boolean(token)}
          profile={profile}
          onLogout={logout}
          onHide={() => setDiscordOpen(false)}
          onToken={applyToken}
          dev={{
            apiBase: API_BASE_EDITABLE ? { value: apiBaseInput, onChange: changeApiBase } : undefined,
            prodFirestore: firestore.prodAvailable
              ? { checked: firestore.target === 'prod', onChange: (on) => firestore.setTarget(on ? 'prod' : 'local') }
              : undefined,
            pasteToken: API_BASE_EDITABLE,
          }}
        />
      ) : (
        <button type="button" className="unhide" aria-label="Show Discord panel" onClick={() => setDiscordOpen(true)}>
          <Avatar profile={profile} size={44} />
        </button>
      )}

      <ToolPanel
        mode={mode}
        onMode={setMode}
        palette={config.palette}
        color={color}
        onColor={setColor}
        brush={brush}
        maxBrush={config.maxBrush}
        onBrush={setBrush}
        info={info}
        onCloseInfo={() => setInfo(null)}
        grid={grid}
        onGrid={setGrid}
      />

      {(paused || error) && (
        <div className="toasts">
          {paused && (
            <output className="toast">
              <strong>Paused</strong>
            </output>
          )}
          {error && (
            <span role="alert" className="toast toast-error">
              {error}
            </span>
          )}
        </div>
      )}

      <output className="readout" aria-label="Cursor and zoom">
        <span>{hover ? `(${hover.x}, ${hover.y})` : '—'}</span>
        <span>x{view.scale.toFixed(1)}</span>
      </output>
    </main>
  )
}
