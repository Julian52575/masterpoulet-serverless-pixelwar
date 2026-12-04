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
import { drawGridLines, fillCells, TileCache, type Pixel, type View } from './tiles'
import { ExpiredTokenError, fetchProfile, type Profile } from './discord'
import { DiscordPanel } from './DiscordPanel'
import { StatsButton } from './StatsButton'
import { cellsToPaint, colorAt, type Stroke } from './brush'
import { shapeCells, type Brush } from './shapes'
import { ImageError, loadImage, stampStroke, svgRaster, toStamp, type ImageSource, type Stamp } from './image'
import { countCells, enqueue, nextPixel, settle, type Pending, type PixelBody } from './buffer'
import { clock, DEFAULT_LIMIT, isLimited, quotaFromRead, quotaFromReply, remainingAt, type Quota } from './quota'
import { ToolPanel, type Grids, type Info, type Mode } from './ToolPanel'
import { MAX_DRAWS, type Draw } from './DrawFeed'
import { loadView, saveView } from './view'
import { Scrollbar } from './Scrollbar'
import { DrawBubbles } from './DrawBubbles'
import { drawMinimap, loadCorners, Minimap } from './Minimap'
import { playerAvatar, playerId, recordDraws, withSelf, type Player } from './players'
import { DRAWS_KEY, isDraw, isPlayer, loadList, PLAYERS_KEY, saveList } from './session'

type Config = { size: number; tile: number; maxBrush: number; palette: Record<string, string> }

// Empty = same origin (compose/dev); set to the API Gateway URL for the Hosting build.
const DEFAULT_API_BASE = import.meta.env.VITE_API_BASE ?? ''
// Dev servers only: lets the local frontend target another gateway, e.g. prod.
const API_BASE_EDITABLE = import.meta.env.DEV
const API_BASE_KEY = 'pixelwar_api_base'
// '' (same origin) or an http(s) URL rebuilt from its parts; null for anything else, so typed or
// stored text never reaches fetch or storage as is.
const parseApiBase = (base: string): string | null => {
  const trimmed = base.trim()
  if (!trimmed) return ''
  try {
    const url = new URL(trimmed)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    return `${url.origin}${url.pathname}`.replace(/\/+$/, '')
  } catch {
    return null
  }
}
const normalizeBase = (base: string) => parseApiBase(base) ?? DEFAULT_API_BASE

function storedApiBase() {
  if (!API_BASE_EDITABLE) return DEFAULT_API_BASE
  try {
    const stored = localStorage.getItem(API_BASE_KEY)
    return stored === null ? DEFAULT_API_BASE : (parseApiBase(stored) ?? DEFAULT_API_BASE)
  } catch {
    return DEFAULT_API_BASE
  }
}
const BYPASS_DISCORD = import.meta.env.VITE_BYPASS_DISCORD === 'true'
const MIN_SCALE = 0.1
const MAX_SCALE = 64
const DEFAULT_CONFIG: Config = {
  size: 10000,
  tile: 256,
  maxBrush: 1000,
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
// Strip lines are 32 px apart, matching STRIPS_PER_TILE strips across a tile.
const STRIP_WIDTH = DEFAULT_CONFIG.tile / STRIPS_PER_TILE
const ZOOM_KEYS = new Set(['+', '=', '-', '_', '0'])
const PREVIEW_ALPHA = 0.5
const BUFFERED_ALPHA = 0.35
// Lets the server's window roll over before the next try.
const RESET_SLACK_MS = 50
// Back-to-back draws race in the backend and some get dropped, so draws are spaced out.
const DRAW_GAP_MS = 150
const SELECT_HIGHLIGHT = '#808080'
// Matches the phone breakpoint in styles.css.
const MOBILE_MAX_WIDTH = 640

const toPixel = (d: DocumentData): Pixel => ({
  x: d.x,
  y: d.y,
  color: d.color,
  author: d.author_name ?? d.author ?? 'anonymous',
  authorId: typeof d.author === 'string' ? d.author : undefined,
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
  drawGapMs = DRAW_GAP_MS,
}: {
  db?: Firestore
  firestore?: typeof firestoreSwitch
  drawGapMs?: number
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const config = DEFAULT_CONFIG
  const cache = useMemo(() => new TileCache(config.tile, config.size), [config.tile, config.size])
  const cacheRef = useRef(cache)
  const [restoredView] = useState(() => loadView(MIN_SCALE, MAX_SCALE))
  const [view, setView] = useState<View>(() => restoredView ?? { x: 0, y: 0, scale: 8 })
  const viewRef = useRef(view)
  const [dims, setDims] = useState({ width: 0, height: 0 })
  const frame = useRef(0)
  // `cell` is where the press started: a click draws there even if the cursor drifted before release.
  const pointer = useRef<{ sx: number; sy: number; moved: boolean; cell: { x: number; y: number } } | null>(null)
  // Every pointer currently down, so two fingers can pinch-zoom.
  const touches = useRef(new Map<number, { x: number; y: number }>())

  const [mode, setMode] = useState<Mode>('draw')
  const [color, setColor] = useState(DEFAULT_CONFIG.palette.red)
  const [brush, setBrush] = useState<Brush>({ size: 1, shape: 'square', outline: false, height: 1 })
  const [imageOn, setImageOn] = useState(false)
  const [imageSource, setImageSource] = useState<ImageSource | null>(null)
  const [svgStamp, setSvgStamp] = useState<{ source: ImageSource; stamp: Stamp } | null>(null)
  // FIXME: Read sessionStorage here, not in the mount effect: the first render looks logged out,
  // so a logged-in reload flashes the blur and the login view for a frame.
  const [token, setToken] = useState<string | null>(null)
  const [apiBaseInput, setApiBaseInput] = useState(storedApiBase)
  const apiBase = normalizeBase(apiBaseInput)
  const [paused, setPaused] = useState(false)
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null)
  const [info, setInfo] = useState<Info | null>(null)
  const [error, setError] = useState('')
  const [grids, setGrids] = useState<Grids>({ pixels: true, strips: false, tiles: false })
  const gridsRef = useRef(grids)
  const [transparent, setTransparent] = useState(false)
  const transparentRef = useRef(transparent)
  const previewRef = useRef<Stroke | null>(null)
  const [draws, setDraws] = useState<Draw[]>(() => loadList(DRAWS_KEY, isDraw, MAX_DRAWS))
  // New keys continue after the restored ones, so the feed and bubbles see them as newer.
  const drawKey = useRef(draws.reduce((max, d) => Math.max(max, d.key), 0))
  const [profile, setProfile] = useState<Profile | null>(null)
  const [quota, setQuota] = useState<Quota | null>(null)
  // Bumped by every draw: a quota read that started before one is older than its reply.
  const drawSeq = useRef(0)
  const [buffered, setBuffered] = useState(false)
  // In memory only: a refresh drops what was not sent yet.
  const [queue, setQueue] = useState<Pending[]>([])
  const queueRef = useRef(queue)
  const queueId = useRef(0)
  const [sending, setSending] = useState(false)
  const [drainRetryAt, setDrainRetryAt] = useState(0)
  const [drainWake, setDrainWake] = useState(0)
  const [discordOpen, setDiscordOpen] = useState(true)
  const [players, setPlayers] = useState<Player[]>(() => loadList(PLAYERS_KEY, isPlayer, Infinity))
  // Read by the strip listeners, which outlive renders.
  const [targetId, setTargetId] = useState<string | null>(null)
  const targetRef = useRef(targetId)

  const lastClearedAt = useRef<number | null>(null)
  const stripSubs = useRef<Map<string, { unsub: () => void; timer?: number }>>(new Map())
  const failedUntil = useRef<Map<string, number>>(new Map())
  const [retryTick, setRetryTick] = useState(0)
  const minimapRef = useRef<HTMLCanvasElement>(null)
  // Tile corners fetched once for the minimap; loaded tiles override them with live pixels.
  const cornersRef = useRef(new Map<string, string>())

  const render = useCallback(() => {
    frame.current = 0
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    const v = viewRef.current
    const { gridSize, tileSize } = cacheRef.current
    const g = gridsRef.current
    cacheRef.current.draw(ctx, v, canvas.width, canvas.height, { transparent: transparentRef.current })
    for (const p of queueRef.current) fillCells(ctx, v, p.cells, p.color, BUFFERED_ALPHA)
    if (previewRef.current) fillCells(ctx, v, previewRef.current.cells, previewRef.current.color, PREVIEW_ALPHA)
    if (g.pixels) drawGridLines(ctx, v, canvas.width, canvas.height, gridSize)
    if (g.strips)
      drawGridLines(ctx, v, canvas.width, canvas.height, gridSize, { stepX: STRIP_WIDTH, stepY: tileSize, lineWidth: 2, minScale: 0 })
    if (g.tiles)
      drawGridLines(ctx, v, canvas.width, canvas.height, gridSize, { stepX: tileSize, stepY: tileSize, lineWidth: 4, minScale: 0 })
    const mm = minimapRef.current?.getContext('2d')
    if (mm)
      drawMinimap(
        mm,
        gridSize,
        tileSize,
        (tx, ty) => cacheRef.current.get(tx * tileSize, ty * tileSize)?.color ?? cornersRef.current.get(`${tx},${ty}`),
      )
  }, [])

  // Follows the targeted player: only their latest pixel of a batch, so a brush does not shake the view.
  const centerOn = useCallback((x: number, y: number) => {
    const canvas = canvasRef.current
    if (!canvas) return
    setView((v) => ({ ...v, x: x + 0.5 - canvas.width / v.scale / 2, y: y + 0.5 - canvas.height / v.scale / 2 }))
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
    setQuota(null)
    // A queue belongs to whoever filled it.
    setQueue([])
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

  // Draw replies only tell the limit after a draw, so a raised limit would stay unseen while the
  // user waits out the old one. `/admin ratelimit` writes limits/<user id>: listening to it reads
  // the quota again on each change, without polling.
  const profileId = profile?.id
  useEffect(() => {
    if (!token) return
    let live = true
    const read = async () => {
      if (document.hidden) return
      const seq = drawSeq.current
      try {
        const res = await fetch(`${apiBase}/api/quota`, { headers: { Authorization: `Bearer ${token}` } })
        if (!res.ok) return
        const next = quotaFromRead(await res.json().catch(() => null), clock())
        if (live && next && seq === drawSeq.current) setQuota(next)
      } catch {
        // The next change or draw reply catches up.
      }
    }
    // The listener's first snapshot does the initial read; without the profile, read once.
    // A listener error (rules not deployed yet) still reads once; draw replies update it from there.
    const unsub = db && profileId ? onSnapshot(doc(db, 'limits', profileId), () => void read(), () => void read()) : (read(), undefined)
    document.addEventListener('visibilitychange', read)
    return () => {
      live = false
      unsub?.()
      document.removeEventListener('visibilitychange', read)
    }
  }, [token, apiBase, db, profileId])

  useEffect(() => {
    gridsRef.current = grids
    schedule()
  }, [grids, schedule])

  useEffect(() => {
    transparentRef.current = transparent
    schedule()
  }, [transparent, schedule])

  useEffect(() => {
    targetRef.current = targetId
  }, [targetId])

  // About half a millisecond for a full feed, so each batch is saved as it arrives.
  useEffect(() => saveList(DRAWS_KEY, draws), [draws])
  useEffect(() => saveList(PLAYERS_KEY, players), [players])

  useEffect(() => {
    queueRef.current = queue
    schedule()
  }, [queue, schedule])

  // A PNG/JPG keeps its own size; an SVG is redrawn whenever the brush size changes, keeping the
  // previous size on screen meanwhile. Tagging it with its source keeps another file's stamp out.
  const svgSize = imageSource && 'svg' in imageSource ? brush.size : 0
  const rasterStamp = useMemo(() => (imageSource && 'raster' in imageSource ? toStamp(imageSource.raster) : null), [imageSource])
  const stamp = rasterStamp ?? (svgStamp?.source === imageSource ? svgStamp.stamp : null)
  useEffect(() => {
    if (!imageSource || !('svg' in imageSource)) return
    let live = true
    svgRaster(imageSource.svg, svgSize)
      .then((raster) => {
        if (live) setSvgStamp({ source: imageSource, stamp: toStamp(raster) })
      })
      .catch((err) => {
        if (live) setError(err instanceof ImageError ? err.message : 'Could not read this image')
      })
    return () => {
      live = false
    }
  }, [imageSource, svgSize])

  // What a click at (x, y) would paint; null while the image tool has no image yet.
  const strokeAt = useCallback(
    (x: number, y: number): Stroke | null => {
      if (!imageOn) return { cells: shapeCells(x, y, brush, config.size), color }
      return stamp ? stampStroke(stamp, x, y, config.size) : null
    },
    [imageOn, stamp, brush, color, config.size],
  )

  // Shows which pixels a click would touch: the brush or image under the cursor, or the one inspected pixel.
  useEffect(() => {
    previewRef.current = !hover
      ? null
      : mode === 'draw'
        ? strokeAt(hover.x, hover.y)
        : { cells: [[hover.x, hover.y]], color: SELECT_HIGHLIGHT }
    schedule()
  }, [hover, mode, strokeAt, schedule])

  // Browser zoom would scale the side panels too; only the canvas zooms, through its own wheel handler.
  // NOTE: This also takes page zoom away from users who need it to read the panels.
  useEffect(() => {
    const onWheel = (e: globalThis.WheelEvent) => {
      if (e.ctrlKey || e.metaKey) e.preventDefault()
    }
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && ZOOM_KEYS.has(e.key)) e.preventDefault()
    }
    const onGesture = (e: Event) => e.preventDefault()
    window.addEventListener('wheel', onWheel, { passive: false })
    window.addEventListener('keydown', onKey)
    // Safari reports trackpad pinches as gesture events instead of ctrl+wheel.
    window.addEventListener('gesturestart', onGesture)
    window.addEventListener('gesturechange', onGesture)
    return () => {
      window.removeEventListener('wheel', onWheel)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('gesturestart', onGesture)
      window.removeEventListener('gesturechange', onGesture)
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
        cornersRef.current.clear()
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
    // Starts the grid's corner just right of the Discord panel (a third of the width) instead of under it;
    // on phones the panel covers the whole width, so there is nothing to clear.
    const left = canvas.width > MOBILE_MAX_WIDTH ? canvas.width / 3 + 24 : 24
    if (canvas.width > 0 && !restoredView) setView((v) => ({ ...v, x: -left / v.scale, y: -24 / v.scale }))
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [])

  // Debounced so panning does not write to storage on every frame.
  useEffect(() => {
    const timer = window.setTimeout(() => saveView(view), 300)
    return () => window.clearTimeout(timer)
  }, [view])

  // NOTE: Fetched once per load (up to one read per tile); corners of tiles never loaded since go stale.
  useEffect(() => {
    if (!db) return
    let cancelled = false
    loadCorners(db, config.size, config.tile)
      .then((colors) => {
        if (cancelled) return
        cornersRef.current = colors
        schedule()
      })
      .catch((err) => console.error(`minimap load failed: ${err.code} ${err.message}`))
    return () => {
      cancelled = true
    }
  }, [db, config.size, config.tile, schedule])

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

    // Zoomed far out, more tiles are visible than the cache holds: loading them would evict and
    // refetch visible tiles on every pan, so only what is already in memory is shown.
    for (const [tx, ty] of tiles.length > cache.maxTiles ? [] : tiles) {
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
      // The first snapshot is the strip's current content; only later ones are fresh draws for the feed.
      // NOTE: The feed only sees live strips, near the view; draws elsewhere on the canvas are not listed.
      let primed = false
      const unsub = onSnapshot(
        q,
        (snap) => {
          const fresh: Draw[] = []
          for (const change of snap.docChanges()) {
            if (change.type === 'removed') continue
            const pixel = toPixel(change.doc.data())
            cacheRef.current.apply(pixel)
            if (primed) fresh.push({ ...pixel, key: ++drawKey.current })
          }
          primed = true
          if (fresh.length) {
            setPlayers((prev) => recordDraws(prev, fresh))
            const hit = [...fresh].reverse().find((d) => playerId(d) === targetRef.current)
            if (hit) centerOn(hit.x, hit.y)
            setDraws((prev) => [...fresh.reverse(), ...prev].slice(0, MAX_DRAWS))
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
  }, [view, dims, cache, db, schedule, dropSub, retryLater, retryTick, config.tile, centerOn])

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

  const listed = useMemo(() => withSelf(players, profile), [players, profile])
  const target = listed.find((p) => p.id === targetId)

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
    touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    // A second finger turns the gesture into a pinch: lifting must not draw.
    if (touches.current.size > 1 && pointer.current) {
      pointer.current.moved = true
      return
    }
    pointer.current = { sx: e.clientX, sy: e.clientY, moved: false, cell: toCell(e.clientX, e.clientY) }
  }

  // Zooms by the change in finger spread around their midpoint, and pans with the midpoint.
  const pinch = (id: number, x: number, y: number) => {
    const [a, b] = [...touches.current.entries()]
    const before = [a[1], b[1]]
    touches.current.set(id, { x, y })
    const after = [touches.current.get(a[0])!, touches.current.get(b[0])!]
    const spread = (p: { x: number; y: number }[]) => Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y)
    const r = canvasRef.current!.getBoundingClientRect()
    const mid = (p: { x: number; y: number }[]) => ({ x: (p[0].x + p[1].x) / 2 - r.left, y: (p[0].y + p[1].y) / 2 - r.top })
    const d0 = spread(before)
    const factor = d0 > 0 ? spread(after) / d0 : 1
    const m0 = mid(before)
    const m1 = mid(after)
    setView((v) => {
      const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, v.scale * factor))
      return { scale, x: m0.x / v.scale + v.x - m1.x / scale, y: m0.y / v.scale + v.y - m1.y / scale }
    })
  }

  const onPointerMove = (e: PointerEvent) => {
    // A finger has no hover: a preview would stay stuck where it last touched.
    if (e.pointerType !== 'touch') {
      const cell = toCell(e.clientX, e.clientY)
      const inGrid = cell.x >= 0 && cell.y >= 0 && cell.x < config.size && cell.y < config.size
      setHover((prev) => (!inGrid ? null : prev?.x === cell.x && prev.y === cell.y ? prev : cell))
    }
    if (touches.current.size > 1 && touches.current.has(e.pointerId)) {
      pinch(e.pointerId, e.clientX, e.clientY)
      return
    }
    if (touches.current.has(e.pointerId)) touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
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

  // Shared by direct and buffered draws: handles logout, pause and the quota a reply reports.
  // The one drawing route: a brush is several of these. Handles logout, pause and the quota a reply reports.
  const postDraw = async (body: PixelBody) => {
    drawSeq.current++
    const res = await fetch(`${apiBase}/api/pixels`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    })
    const reply = res.status === 202 || res.status === 429 ? await res.json().catch(() => null) : null
    const next = reply ? quotaFromReply(res.status, reply, clock()) : null
    if (res.status === 401) {
      sessionStorage.removeItem('pixelwar_token')
      setToken(null)
    } else if (res.status === 423) {
      setPaused(true)
    } else if (next) {
      setQuota(next)
    }
    return { res, next }
  }

  const paint = async (x: number, y: number) => {
    setError('')
    if (!token && !BYPASS_DISCORD) {
      setError('Please log in with Discord to draw')
      return
    }
    const full = strokeAt(x, y)
    if (!full) {
      setError('Pick an image to draw first')
      return
    }
    const stroke = profile ? cellsToPaint((px, py) => cache.get(px, py), full, profile.id) : full
    const { cells } = stroke
    // Cells skipped as already painted still replace their queued versions, which would paint over them.
    if (buffered) {
      const id = ++queueId.current
      setQueue((q) => enqueue(q, { id, ...stroke }, full.cells))
      return
    }
    if (!cells.length) return
    // A brush bigger than a whole window could never be drawn in one go, whatever is left of it.
    const cap = quota?.limit ?? DEFAULT_LIMIT
    if (cells.length > cap) {
      setError(`Brush too big: ${cells.length} px, the limit is ${cap} px per minute (turn on Buffer to queue it)`)
      return
    }
    if (paused) {
      setError('Drawing is paused')
      return
    }
    // The server would refuse anyway until the window ends.
    if (isLimited(quota, clock())) {
      setError(`${DRAW_ERRORS[429]} (retry in ${Math.ceil((quota!.resetAt - clock()) / 1000)}s)`)
      return
    }
    // Without Buffer a brush is all or nothing. Until the first draw replies, the backend default is assumed.
    let left = remainingAt(quota, clock())
    if (cells.length > left) {
      setError(`Brush too big: ${cells.length} px, ${left} left this minute (turn on Buffer to queue it)`)
      return
    }

    // One request per pixel, in order; stops where the quota runs out instead of collecting 429s.
    // NOTE: Sequential on purpose: web-proxy's quota check is not atomic, so parallel requests could
    // all get a 202 and then be dropped by draw-pixel.
    let drawn = 0
    try {
      for (const [i, [cx, cy]] of cells.entries()) {
        if (left <= 0) break
        if (i > 0) await new Promise((r) => window.setTimeout(r, drawGapMs))
        const { res, next } = await postDraw({ x: cx, y: cy, color: colorAt(stroke.color, i) })
        if (!res.ok) {
          const retryAfter = res.headers.get('Retry-After')
          const baseMsg = DRAW_ERRORS[res.status] ?? 'Could not draw'
          const notes = [
            res.status === 429 && retryAfter ? `retry in ${retryAfter}s` : '',
            cells.length > 1 ? `${drawn}/${cells.length} pixels drawn` : '',
          ].filter(Boolean)
          setError(notes.length ? `${baseMsg} (${notes.join(', ')})` : baseMsg)
          return
        }
        drawn++
        if (next) left = next.remaining
      }
    } catch {
      setError('Could not reach backend')
      return
    }
    if (drawn < cells.length) setError(`${DRAW_ERRORS[429]} (${drawn}/${cells.length} pixels drawn)`)
  }

  // Sends the buffer one pixel at a time, waiting out rate limits, pauses and failures.
  useEffect(() => {
    if (sending || !queue.length || paused || (!token && !BYPASS_DISCORD)) return
    const at = clock()
    const waitUntil = Math.max(drainRetryAt, isLimited(quota, at) ? quota!.resetAt + RESET_SLACK_MS : 0)
    if (waitUntil > at) {
      const timer = window.setTimeout(() => setDrainWake((n) => n + 1), waitUntil - at)
      return () => window.clearTimeout(timer)
    }
    const head = queue[0]
    const sent = nextPixel(head)
    setSending(true)
    postDraw(sent)
      .then(({ res }) => {
        // NOTE: A 202 only means queued: draw-pixel may still drop the pixel when a Discord draw used
        // the quota meanwhile, and the buffer does not resend it.
        if (res.status === 202) {
          setQueue((q) => settle(q, head.id, sent))
          setDrainRetryAt(clock() + drawGapMs)
        } else if (res.status !== 429 && res.status !== 401 && res.status !== 423) setDrainRetryAt(clock() + RETRY_DELAY_MS)
      })
      .catch(() => setDrainRetryAt(clock() + RETRY_DELAY_MS))
      .finally(() => setSending(false))
    // postDraw is rebuilt every render; the state it reads is listed here.
  }, [queue, quota, paused, token, sending, drainRetryAt, drainWake, apiBase, drawGapMs])


  // The finger left after a pinch pans on from where it is, instead of jumping.
  const releasePointer = (id: number) => {
    touches.current.delete(id)
    const rest = [...touches.current.values()][0]
    if (rest && pointer.current) {
      pointer.current.sx = rest.x
      pointer.current.sy = rest.y
    }
    return Boolean(rest)
  }

  const onPointerUp = (e: PointerEvent) => {
    if (releasePointer(e.pointerId)) return
    const p = pointer.current
    pointer.current = null
    if (!p || p.moved) return
    const { x, y } = p.cell
    if (x < 0 || y < 0 || x >= config.size || y >= config.size) return
    if (mode === 'select' || e.shiftKey) {
      setMode('select')
      void inspect(x, y)
    } else void paint(x, y)
  }


  const pickImage = (file: File) => {
    setError('')
    loadImage(file)
      .then(setImageSource)
      .catch((err) => setError(err instanceof ImageError ? err.message : 'Could not read this image'))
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
    const safe = parseApiBase(value)
    if (safe === null) return // half-typed URL: keep the last valid one stored
    try {
      localStorage.setItem(API_BASE_KEY, safe)
    } catch {
      // Storage blocked: the value just lasts for this page.
    }
  }

  return (
    <main className={token ? 'app' : 'app locked'}>
      <div className="backdrop" aria-hidden="true" />

      <canvas
        ref={canvasRef}
        className="stage"
        style={{ cursor: mode === 'select' ? 'help' : 'crosshair' }}
        onWheel={onWheel}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={(e) => {
          if (!releasePointer(e.pointerId)) pointer.current = null
        }}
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
          draws={draws}
          players={listed}
          targetId={targetId}
          onTarget={setTargetId}
          dev={{
            apiBase: API_BASE_EDITABLE ? { value: apiBaseInput, onChange: changeApiBase } : undefined,
            prodFirestore: firestore.prodAvailable
              ? { checked: firestore.target === 'prod', onChange: (on) => firestore.setTarget(on ? 'prod' : 'local') }
              : undefined,
            pasteToken: API_BASE_EDITABLE,
          }}
        />
      ) : (
        <StatsButton
          profile={profile}
          quota={quota}
          onOpen={() => setDiscordOpen(true)}
          target={target ? { name: target.name, avatarUrl: playerAvatar(target.id, profile) } : null}
        />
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
        buffered={buffered}
        onBuffered={setBuffered}
        image={{ on: imageOn, name: imageSource?.name, scales: Boolean(imageSource && 'svg' in imageSource) }}
        onImage={setImageOn}
        onImageFile={pickImage}
        info={info}
        onCloseInfo={() => setInfo(null)}
        grids={grids}
        onGrids={setGrids}
        transparent={transparent}
        onTransparent={setTransparent}
      />

      {(paused || error || queue.length > 0) && (
        <div className="toasts">
          {queue.length > 0 && (
            <button
              type="button"
              className="toast toast-buffer"
              aria-label="Buffered pixels"
              title="Click to clear the buffer"
              onClick={() => setQueue([])}
            >
              {countCells(queue)} px buffered <span aria-hidden="true">✕</span>
            </button>
          )}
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

      <DrawBubbles draws={draws} profile={profile} active={Boolean(token) && !discordOpen} />

      <Scrollbar
        axis="x"
        className={discordOpen || !token ? 'beside-discord' : undefined}
        offset={view.x}
        scale={view.scale}
        total={config.size}
        onScroll={(x) => setView((v) => ({ ...v, x }))}
      />
      <Scrollbar
        axis="y"
        offset={view.y}
        scale={view.scale}
        total={config.size}
        onScroll={(y) => setView((v) => ({ ...v, y }))}
      />

      <Minimap
        canvasRef={minimapRef}
        view={view}
        width={dims.width}
        height={dims.height}
        gridSize={config.size}
        transparent={transparent}
        onCenter={(x, y) => setView((v) => ({ ...v, x: x - dims.width / v.scale / 2, y: y - dims.height / v.scale / 2 }))}
      >
        <output className="readout" aria-label="Cursor and zoom">
          <span>{hover ? `(${hover.x}, ${hover.y})` : '—'}</span>
          <span>x{view.scale.toFixed(1)}</span>
        </output>
      </Minimap>
    </main>
  )
}
