import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react'
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest'
import App from './App'

type DocCallback = (snap: { exists: () => boolean; data: () => Record<string, unknown> }) => void
type QueryCallback = (snap: {
  docChanges: () => Array<{
    type: 'added' | 'modified' | 'removed'
    doc: { data: () => Record<string, unknown> }
  }>
}) => void

let docListeners: Map<string, DocCallback>
let queryListeners: Map<string, QueryCallback>
let queryErrors: Map<string, (err: { code: string; message: string }) => void>
let docErrors: Map<string, (err: { code: string; message: string }) => void>
let mockDocs: Map<string, Record<string, unknown>>
let tileDocs: Map<string, Record<string, unknown>[]>
let tileLoads: string[]
let cornerLoads: string[][]
let colors: string[]
let strokes: number
let fetchMock: ReturnType<typeof vi.fn>
let replies: Record<string, { status?: number; headers?: Record<string, string>; body?: unknown }>
// RGBA pixels an uploaded image reads back as, row by row; unset, every pixel is opaque black.
let imagePixels: number[][] | null

vi.mock('firebase/firestore', () => {
  return {
    getFirestore: () => ({}),
    connectFirestoreEmulator: () => {},
    doc: (_db: unknown, col: string, id: string) => ({ path: `${col}/${id}`, col, id }),
    collection: (_db: unknown, path: string) => ({ path }),
    where: (field: string, op: string, val: unknown) => ({ field, op, val }),
    limit: (n: number) => ({ limit: n }),
    orderBy: () => ({}),
    documentId: () => '__name__',
    startAfter: () => ({ startAfter: true }),
    query: (colRef: { path: string }, ...constraints: Array<{ field?: string; op?: string; val?: unknown }>) => {
      const tile = constraints.find((c) => c.field === 'tile')?.val as string | undefined
      const x0 = constraints.find((c) => c.field === 'x' && c.op === '>=')?.val as number | undefined
      const after = constraints.some((c) => 'startAfter' in c)
      const ids = constraints.find((c) => c.field === '__name__' && c.op === 'in')?.val as string[] | undefined
      if (ids) return { path: colRef.path, ids }
      // Strip queries are keyed like the app's strip keys: <tx>_<ty>_<strip>.
      return { path: colRef.path, tile, after, key: x0 === undefined ? tile : `${tile}_${(x0 % 256) / 32}` }
    },
    onSnapshot: (
      target: { path: string; key?: string },
      onNext: (snap: unknown) => void,
      onError?: (err: { code: string; message: string }) => void,
    ) => {
      const key = target.key
      if (key) {
        queryListeners.set(key, onNext as QueryCallback)
        if (onError) queryErrors.set(key, onError)
      }
      else {
        docListeners.set(target.path, onNext as DocCallback)
        if (onError) docErrors.set(target.path, onError)
      }
      return () => {
        if (key) queryListeners.delete(key)
        else docListeners.delete(target.path)
      }
    },
    getDocs: async (target: { tile: string; after: boolean; ids?: string[] }) => {
      if (target.ids) {
        cornerLoads.push(target.ids)
        const docs = target.ids.filter((id) => mockDocs.has(`pixels/${id}`))
        return { docs: docs.map((id) => ({ id, data: () => mockDocs.get(`pixels/${id}`)! })) }
      }
      tileLoads.push(target.tile)
      // Every doc fits on the first page; a follow-up page is empty.
      return { docs: target.after ? [] : (tileDocs.get(target.tile) ?? []).map((d) => ({ data: () => d })) }
    },
    getDoc: async (docRef: { path: string }) => {
      const data = mockDocs.get(docRef.path)
      return {
        exists: () => Boolean(data),
        data: () => data || {},
      }
    },
  }
})

const reply = ({ status = 200, headers = {}, body = {} }: { status?: number; headers?: Record<string, string>; body?: unknown }) => ({
  ok: status < 400,
  status,
  headers: new Headers(headers),
  json: async () => body,
})

beforeEach(() => {
  docListeners = new Map()
  queryListeners = new Map()
  queryErrors = new Map()
  docErrors = new Map()
  mockDocs = new Map()
  tileDocs = new Map()
  tileLoads = []
  cornerLoads = []
  colors = []
  strokes = 0
  replies = {}
  imagePixels = null
  sessionStorage.clear()
  localStorage.clear()
  window.location.hash = ''

  fetchMock = vi.fn(async (url: string) => reply(replies[url] ?? {}))
  vi.stubGlobal('fetch', fetchMock)
  HTMLCanvasElement.prototype.getContext = vi.fn().mockReturnValue({
    fillRect() {},
    clearRect() {},
    strokeRect() {},
    save() {},
    restore() {},
    drawImage() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    stroke() {
      strokes++
    },
    set fillStyle(c: string) {
      colors.push(c)
    },
    getImageData: (_x: number, _y: number, w: number, h: number) => ({
      data: Uint8ClampedArray.from((imagePixels ?? Array.from({ length: w * h }, () => [0, 0, 0, 255])).flat()),
    }),
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  delete (HTMLCanvasElement.prototype as { clientWidth?: number }).clientWidth
  delete (HTMLCanvasElement.prototype as { clientHeight?: number }).clientHeight
})

const sizeCanvas = (width: number, height: number) => {
  Object.defineProperty(HTMLCanvasElement.prototype, 'clientWidth', { configurable: true, get: () => width })
  Object.defineProperty(HTMLCanvasElement.prototype, 'clientHeight', { configurable: true, get: () => height })
}

const DISCORD_ME = 'https://discord.com/api/v10/users/@me'

const calls = (prefix: string) => fetchMock.mock.calls.filter(([u]) => String(u).startsWith(prefix))

// No gap between draws by default, so brush tests stay fast; one test checks the real gap.
async function setup(drawGapMs = 0) {
  const utils = render(<App drawGapMs={drawGapMs} />)
  const canvas = utils.container.querySelector('canvas')!
  const click = (opts: object = {}) => {
    fireEvent.pointerDown(canvas, { clientX: 20, clientY: 20, pointerId: 1 })
    fireEvent.pointerUp(canvas, { clientX: 20, clientY: 20, pointerId: 1, ...opts })
  }
  return { canvas, click, ...utils }
}

// jsdom does not decode images: each one loads as natural.width × natural.height.
function stubImages(natural: { width: number; height: number }) {
  vi.stubGlobal(
    'Image',
    class {
      onload = () => {}
      naturalWidth = natural.width
      naturalHeight = natural.height
      src = ''
      constructor() {
        queueMicrotask(() => this.onload())
      }
    },
  )
  vi.stubGlobal('URL', { ...URL, createObjectURL: () => 'blob:image', revokeObjectURL: () => {} })
}

const upload = (name: string, type: string, body = '') =>
  fireEvent.change(screen.getByLabelText('Image file'), { target: { files: [new File([body], name, { type })] } })

const sentPixels = () => calls('/api/pixels').map(([, o]) => JSON.parse(o.body))

describe('App', () => {
  it('renders login link when logged out, and requires login to draw', async () => {
    const { click } = await setup()
    expect(screen.getByRole('button', { name: /login with discord/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /login with discord/i })).toHaveAttribute('href', '/api/auth/login')

    click()
    expect(await screen.findByRole('alert')).toHaveTextContent(/please log in with discord to draw/i)
    expect(calls('/api/pixels')).toHaveLength(0)
  })

  it('reads token from URL fragment, stores it, and draws a pixel', async () => {
    window.location.hash = '#access_token=secret_discord_token&token_type=Bearer&expires_in=604800'
    const { click } = await setup()

    expect(await screen.findByText('Logged in')).toBeInTheDocument()
    expect(sessionStorage.getItem('pixelwar_token')).toBe('secret_discord_token')

    click()
    await waitFor(() => expect(calls('/api/pixels')).toHaveLength(1))
    const [url, opts] = calls('/api/pixels')[0]
    expect(url).toBe('/api/pixels')
    expect(opts.headers.Authorization).toBe('Bearer secret_discord_token')
    expect(JSON.parse(opts.body)).toEqual({ x: 2, y: 2, color: '#e50000' })
  })

  it('remembers the view across reloads', async () => {
    localStorage.setItem('pixelwar_view', JSON.stringify({ x: 100, y: 50, scale: 4 }))
    window.location.hash = '#access_token=secret_discord_token&token_type=Bearer&expires_in=604800'
    sizeCanvas(900, 600)
    const { canvas, click, unmount } = await setup()
    expect(screen.getByText('x4.0')).toBeInTheDocument()

    click()
    await waitFor(() => expect(calls('/api/pixels')).toHaveLength(1))
    expect(JSON.parse(calls('/api/pixels')[0][1].body)).toMatchObject({ x: 105, y: 55 })

    fireEvent.wheel(canvas, { deltaY: -1, clientX: 0, clientY: 0 })
    await waitFor(() => expect(JSON.parse(localStorage.getItem('pixelwar_view')!).scale).toBeGreaterThan(4))
    unmount()
  })

  it('logs out and clears session token', async () => {
    sessionStorage.setItem('pixelwar_token', 'my_token')
    await setup()
    expect(screen.getByText('Logged in')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Logout' }))
    expect(screen.queryByText('Logged in')).toBeNull()
    expect(sessionStorage.getItem('pixelwar_token')).toBeNull()
    expect(screen.getByRole('button', { name: /login with discord/i })).toBeInTheDocument()
  })

  it('draws a brush as one /api/pixels request per pixel, in order', async () => {
    sessionStorage.setItem('pixelwar_token', 'token_123')
    const { click } = await setup()

    fireEvent.change(screen.getByLabelText('Brush'), { target: { value: '4' } })
    fireEvent.click(screen.getByLabelText('Color blue'))
    click()

    // The square around (2, 2), row by row.
    const square = [1, 2, 3, 4].flatMap((y) => [1, 2, 3, 4].map((x) => ({ x, y, color: '#0083c7' })))
    await waitFor(() => expect(calls('/api/pixels')).toHaveLength(16))
    expect(calls('/api/pixels').map(([, o]) => JSON.parse(o.body))).toEqual(square)
    expect(calls('/api/brush')).toHaveLength(0)
  })

  it('waits between the requests of a brush', async () => {
    sessionStorage.setItem('pixelwar_token', 'token_123')
    const sentAt: number[] = []
    fetchMock.mockImplementation(async (url: string) => {
      if (url === '/api/pixels') sentAt.push(performance.now())
      return reply(url === '/api/pixels' ? { status: 202, body: { accepted: 1, limit: 20, remaining: 19, reset_in_ms: 30000 } } : {})
    })
    const { click } = await setup(100)
    fireEvent.change(screen.getByLabelText('Brush'), { target: { value: '2' } })
    click()

    await waitFor(() => expect(sentAt).toHaveLength(4))
    for (let i = 1; i < sentAt.length; i++) expect(sentAt[i] - sentAt[i - 1]).toBeGreaterThanOrEqual(95)
  })

  it('stops a brush where the quota runs out and says how much was drawn', async () => {
    sessionStorage.setItem('pixelwar_token', 'token_123')
    const remaining = [1, 0]
    fetchMock.mockImplementation(async (url: string) =>
      reply(url === '/api/pixels' ? { status: 202, body: { accepted: 1, limit: 20, remaining: remaining.shift(), reset_in_ms: 30000 } } : {}),
    )
    const { click } = await setup()
    fireEvent.change(screen.getByLabelText('Brush'), { target: { value: '2' } })
    click()

    expect((await screen.findByRole('alert')).textContent).toBe('Slow down: rate limited (2/4 pixels drawn)')
    expect(calls('/api/pixels')).toHaveLength(2)
  })

  it('refuses a brush bigger than the pixels left this minute unless Buffer is on', async () => {
    sessionStorage.setItem('pixelwar_token', 'token_123')
    replies['/api/pixels'] = { status: 202, body: { accepted: 1, limit: 20, remaining: 3, reset_in_ms: 30000 } }
    const { click } = await setup()
    click()
    await waitFor(() => expect(calls('/api/pixels')).toHaveLength(1))

    fireEvent.change(screen.getByLabelText('Brush'), { target: { value: '2' } })
    click()
    expect((await screen.findByRole('alert')).textContent).toBe('Brush too big: 4 px, 3 left this minute (turn on Buffer to queue it)')
    await new Promise((r) => setTimeout(r, 20))
    expect(calls('/api/pixels')).toHaveLength(1)

    // A brush that fits is still drawn.
    fireEvent.click(screen.getByRole('button', { name: 'Shape rectangle' }))
    fireEvent.change(screen.getByLabelText('Height'), { target: { value: '1' } })
    click()
    await waitFor(() => expect(calls('/api/pixels')).toHaveLength(3))
    expect(screen.queryByRole('alert')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Shape square' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Buffer' }))
    click()
    await waitFor(() => expect(calls('/api/pixels')).toHaveLength(7))
  })

  it('refuses a brush bigger than the base rate limit before any draw replied, unless Buffer is on', async () => {
    sessionStorage.setItem('pixelwar_token', 'token_123')
    const { click } = await setup()
    fireEvent.change(screen.getByLabelText('Brush'), { target: { value: '5' } })
    click()
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Brush too big: 25 px, the limit is 20 px per minute (turn on Buffer to queue it)',
    )
    expect(calls('/api/pixels')).toHaveLength(0)

    replies['/api/pixels'] = { status: 429, body: { limit: 20, retry_after: 60, reset_in_ms: 60000 } }
    fireEvent.click(screen.getByRole('checkbox', { name: 'Buffer' }))
    click()
    expect(await screen.findByLabelText('Buffered pixels')).toHaveTextContent('25 px buffered')
  })

  it('reads the limit an admin set at login and draws a brush up to it', async () => {
    sessionStorage.setItem('pixelwar_token', 'tok')
    replies['/api/quota'] = { body: { limit: 100, remaining: 100, reset_in_ms: 30000, paused: false } }
    const { click } = await setup()
    fireEvent.click(screen.getByRole('button', { name: 'Hide Discord panel' }))
    await waitFor(() => expect(screen.getByLabelText('Pixels left')).toHaveTextContent('100/100 px'))
    // Nothing used yet: no window to count down.
    await waitFor(() => expect(screen.queryByLabelText('Quota reset countdown')).toBeNull())
    expect(calls('/api/quota')[0][1]).toMatchObject({ headers: { Authorization: 'Bearer tok' } })

    fireEvent.change(screen.getByLabelText('Brush'), { target: { value: '5' } })
    click()
    await waitFor(() => expect(calls('/api/pixels')).toHaveLength(25))
  })

  it('resumes a buffer waiting out the old limit once an admin raises it', async () => {
    sessionStorage.setItem('pixelwar_token', 'tok')
    replies[DISCORD_ME] = { body: { id: '80351110224678912', username: 'nelly', avatar: 'abc' } }
    replies['/api/quota'] = { body: { limit: 20, remaining: 0, reset_in_ms: 60000, paused: false } }
    const { click } = await setup()
    await waitFor(() => expect(docListeners.has('limits/80351110224678912')).toBe(true))
    act(() => docListeners.get('limits/80351110224678912')!({ exists: () => false, data: () => ({}) }))
    fireEvent.click(screen.getByRole('button', { name: 'Hide Discord panel' }))
    await waitFor(() => expect(screen.getByLabelText('Pixels left')).toHaveTextContent('0/20 px'))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Buffer' }))
    fireEvent.change(screen.getByLabelText('Brush'), { target: { value: '2' } })
    click()
    expect(await screen.findByLabelText('Buffered pixels')).toHaveTextContent('4 px buffered')
    expect(calls('/api/pixels')).toHaveLength(0)

    replies['/api/quota'] = { body: { limit: 100, remaining: 100, reset_in_ms: 59000, paused: false } }
    replies['/api/pixels'] = { status: 202, body: { accepted: 1, limit: 100, remaining: 99, reset_in_ms: 59000 } }
    act(() => docListeners.get('limits/80351110224678912')!({ exists: () => true, data: () => ({ limit: 100 }) }))
    await waitFor(() => expect(calls('/api/pixels')).toHaveLength(4))
    expect(screen.getByLabelText('Pixels left')).toHaveTextContent('/100 px')
  })

  it('reads the quota only when the limit changes, never on a timer', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setInterval', 'setTimeout'] })
    try {
      sessionStorage.setItem('pixelwar_token', 'tok')
      replies[DISCORD_ME] = { body: { id: '80351110224678912', username: 'nelly', avatar: 'abc' } }
      replies['/api/quota'] = { body: { limit: 20, remaining: 20, reset_in_ms: 60000, paused: false } }
      await setup()
      await waitFor(() => expect(docListeners.has('limits/80351110224678912')).toBe(true))
      const before = calls('/api/quota').length
      await act(async () => {
        vi.advanceTimersByTime(5 * 60_000)
      })
      expect(calls('/api/quota')).toHaveLength(before)
    } finally {
      vi.useRealTimers()
    }
  })

  it('reads the quota again when the rules refuse the limits listener', async () => {
    sessionStorage.setItem('pixelwar_token', 'tok')
    replies[DISCORD_ME] = { body: { id: '80351110224678912', username: 'nelly', avatar: 'abc' } }
    replies['/api/quota'] = { body: { limit: 20, remaining: 20, reset_in_ms: 60000, paused: false } }
    await setup()
    fireEvent.click(await screen.findByRole('button', { name: 'Hide Discord panel' }))
    await waitFor(() => expect(docErrors.has('limits/80351110224678912')).toBe(true))
    await waitFor(() => expect(screen.getByLabelText('Pixels left')).toHaveTextContent('20/20 px'))
    // Raised between the login read and the refused listener.
    replies['/api/quota'] = { body: { limit: 4000, remaining: 4000, reset_in_ms: 60000, paused: false } }
    act(() => docErrors.get('limits/80351110224678912')!({ code: 'permission-denied', message: 'denied' }))
    await waitFor(() => expect(screen.getByLabelText('Pixels left')).toHaveTextContent('4000/4000 px'))
  })

  it('reads the quota once when the Discord profile is unavailable', async () => {
    sessionStorage.setItem('pixelwar_token', 'tok')
    replies[DISCORD_ME] = { status: 500 }
    replies['/api/quota'] = { body: { limit: 30, remaining: 30, reset_in_ms: 60000, paused: false } }
    await setup()
    await waitFor(() => expect(calls('/api/quota')).toHaveLength(1))
    expect([...docListeners.keys()].some((k) => k.startsWith('limits/'))).toBe(false)
  })

  it('does not read the quota while logged out', async () => {
    await setup()
    await new Promise((r) => setTimeout(r, 20))
    expect(calls('/api/quota')).toHaveLength(0)
  })

  it('clears the buffer when its count is clicked', async () => {
    sessionStorage.setItem('pixelwar_token', 'tok')
    replies['/api/pixels'] = { status: 429, body: { limit: 20, retry_after: 60, reset_in_ms: 60000 } }
    const { click } = await setup()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Buffer' }))
    fireEvent.change(screen.getByLabelText('Brush'), { target: { value: '2' } })
    click()
    fireEvent.click(await screen.findByRole('button', { name: 'Buffered pixels' }))
    expect(screen.queryByLabelText('Buffered pixels')).toBeNull()
  })

  it('keeps only the newest version of a pixel buffered twice', async () => {
    sessionStorage.setItem('pixelwar_token', 'tok')
    replies['/api/pixels'] = { status: 429, body: { limit: 20, retry_after: 60, reset_in_ms: 60000 } }
    const { click } = await setup()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Buffer' }))
    click()
    expect(await screen.findByLabelText('Buffered pixels')).toHaveTextContent('1 px buffered')
    fireEvent.click(screen.getByRole('button', { name: 'Color blue' }))
    click()
    await new Promise((r) => setTimeout(r, 20))
    expect(screen.getByLabelText('Buffered pixels')).toHaveTextContent('1 px buffered')
  })

  it('draws the pixels of the chosen shape, outline and rectangle height', async () => {
    sessionStorage.setItem('pixelwar_token', 'token_123')
    const { click, canvas } = await setup()
    fireEvent.change(screen.getByLabelText('Brush'), { target: { value: '6' } })
    fireEvent.click(screen.getByRole('button', { name: 'Shape rectangle' }))
    fireEvent.change(screen.getByLabelText('Height'), { target: { value: '3' } })
    fireEvent.click(screen.getByRole('checkbox', { name: 'Outline' }))
    click()
    // A 6×3 outline around (2, 2): full top and bottom rows, the two ends in between.
    const row = (y: number) => [0, 1, 2, 3, 4, 5].map((x) => [x, y])
    const outline = [...row(1), [0, 2], [5, 2], ...row(3)]
    await waitFor(() => expect(calls('/api/pixels')).toHaveLength(14))
    expect(calls('/api/pixels').map(([, o]) => JSON.parse(o.body))).toEqual(outline.map(([x, y]) => ({ x, y, color: '#e50000' })))

    // Height only exists for rectangles; every shape is a single pixel at size 1.
    fireEvent.click(screen.getByRole('button', { name: 'Shape star' }))
    expect(screen.queryByLabelText('Height')).toBeNull()
    fireEvent.change(screen.getByLabelText('Brush'), { target: { value: '1' } })
    fireEvent.pointerMove(canvas, { clientX: 20, clientY: 20 })
    click()
    await waitFor(() => expect(calls('/api/pixels')).toHaveLength(15))
    expect(JSON.parse(calls('/api/pixels')[14][1].body)).toEqual({ x: 2, y: 2, color: '#e50000' })
  })

  it('draws where the press started even if the cursor drifted to another cell before release', async () => {
    sessionStorage.setItem('pixelwar_token', 'token_123')
    const { canvas } = await setup()
    fireEvent.pointerDown(canvas, { clientX: 23, clientY: 20, pointerId: 1 })
    fireEvent.pointerMove(canvas, { clientX: 25, clientY: 20, pointerId: 1 })
    fireEvent.pointerUp(canvas, { clientX: 25, clientY: 20, pointerId: 1 })
    await waitFor(() => expect(calls('/api/pixels')).toHaveLength(1))
    expect(sentPixels()).toEqual([{ x: 2, y: 2, color: '#e50000' }])
  })

  it('draws an uploaded PNG one pixel per cell in its own colors, skipping transparent pixels', async () => {
    sessionStorage.setItem('pixelwar_token', 'token_123')
    stubImages({ width: 2, height: 2 })
    imagePixels = [[255, 0, 0, 255], [9, 9, 9, 0], [0, 255, 0, 255], [0, 0, 255, 255]]
    const { click } = await setup()
    fireEvent.click(screen.getByRole('button', { name: 'Shape image' }))
    expect(screen.getByRole('button', { name: 'Shape image' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Shape square' })).toHaveAttribute('aria-pressed', 'false')

    click()
    expect(await screen.findByRole('alert')).toHaveTextContent('Pick an image to draw first')

    upload('art.png', 'image/png')
    expect(await screen.findByText('art.png')).toBeInTheDocument()
    // A PNG keeps its own size: no brush size, no outline.
    expect(screen.queryByLabelText('Brush')).toBeNull()
    expect(screen.queryByRole('checkbox', { name: 'Outline' })).toBeNull()

    colors = []
    click()
    await waitFor(() => expect(calls('/api/pixels')).toHaveLength(3))
    expect(sentPixels()).toEqual([
      { x: 2, y: 2, color: '#ff0000' },
      { x: 2, y: 3, color: '#00ff00' },
      { x: 3, y: 3, color: '#0000ff' },
    ])

    // Picking a shape again leaves the image tool.
    fireEvent.click(screen.getByRole('button', { name: 'Shape circle' }))
    expect(screen.queryByLabelText('Image file')).toBeNull()
    expect(screen.getByLabelText('Brush')).toBeInTheDocument()
  })

  it('ignores the image pixels that fall off the grid', async () => {
    sessionStorage.setItem('pixelwar_token', 'token_123')
    stubImages({ width: 3, height: 3 })
    const { canvas } = await setup()
    fireEvent.click(screen.getByRole('button', { name: 'Shape image' }))
    upload('dot.jpg', 'image/jpeg')
    await screen.findByText('dot.jpg')
    fireEvent.pointerDown(canvas, { clientX: 4, clientY: 4, pointerId: 1 })
    fireEvent.pointerUp(canvas, { clientX: 4, clientY: 4, pointerId: 1 })
    await waitFor(() => expect(calls('/api/pixels')).toHaveLength(4))
    expect(sentPixels().map(({ x, y }) => [x, y])).toEqual([[0, 0], [1, 0], [0, 1], [1, 1]])
  })

  it('refuses unsupported and oversized images', async () => {
    stubImages({ width: 10001, height: 5 })
    await setup()
    fireEvent.click(screen.getByRole('button', { name: 'Shape image' }))
    upload('anim.gif', 'image/gif')
    expect(await screen.findByRole('alert')).toHaveTextContent('Only PNG, JPG and SVG images are supported')
    upload('huge.png', 'image/png')
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('limited to 10000×10000 pixels (this one is 10001×5)'))
  })

  it('scales an SVG with the brush size and buffers its colored pixels', async () => {
    sessionStorage.setItem('pixelwar_token', 'token_123')
    replies['/api/pixels'] = { status: 202, body: { accepted: 1, limit: 20, remaining: 19, reset_in_ms: 30000 } }
    stubImages({ width: 0, height: 0 })
    const { click, canvas } = await setup()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Buffer' }))
    fireEvent.click(screen.getByRole('button', { name: 'Shape image' }))
    upload('logo.svg', 'image/svg+xml', '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4"/>')
    await screen.findByText('logo.svg')
    imagePixels = [[1, 2, 3, 255], [4, 5, 6, 255], [7, 8, 9, 255], [10, 11, 12, 255]]
    fireEvent.change(screen.getByLabelText('Brush'), { target: { value: '2' } })
    // The preview shows the SVG once it is redrawn at the new size.
    fireEvent.pointerMove(canvas, { clientX: 20, clientY: 20 })
    await waitFor(() => expect(colors).toContain('#0a0b0c'))
    click()
    await waitFor(() => expect(calls('/api/pixels')).toHaveLength(4))
    expect(sentPixels()).toEqual([
      { x: 2, y: 2, color: '#010203' },
      { x: 3, y: 2, color: '#040506' },
      { x: 2, y: 3, color: '#070809' },
      { x: 3, y: 3, color: '#0a0b0c' },
    ])
  })

  it.each([
    [401, 'Session expired: please log in again'],
    [423, 'Drawing is paused'],
    [429, 'Slow down: rate limited'],
    [503, 'Discord temporarily unavailable, please retry'],
    [500, 'Could not draw'],
  ])('explains a %i draw response', async (status, message) => {
    sessionStorage.setItem('pixelwar_token', 'token_123')
    replies['/api/pixels'] = { status }
    const { click } = await setup()
    click()
    expect(await screen.findByRole('alert')).toHaveTextContent(message)
    if (status === 401) {
      expect(sessionStorage.getItem('pixelwar_token')).toBeNull()
    }
  })

  it('shows retry after seconds on 429 rate limit', async () => {
    sessionStorage.setItem('pixelwar_token', 'token_123')
    replies['/api/pixels'] = { status: 429, headers: { 'Retry-After': '15' } }
    const { click } = await setup()
    click()
    expect(await screen.findByRole('alert')).toHaveTextContent('Slow down: rate limited (retry in 15s)')
  })

  it('handles auth error in URL fragment', async () => {
    window.location.hash = '#auth_error=access_denied'
    await setup()
    expect(await screen.findByRole('alert')).toHaveTextContent('Authentication error: access_denied')
  })

  it('listens to canvas pause state from Firestore', async () => {
    await setup()
    expect(screen.queryByText('Paused')).toBeNull()

    const canvasListener = docListeners.get('state/canvas')
    expect(canvasListener).toBeDefined()

    act(() => {
      canvasListener!({
        exists: () => true,
        data: () => ({ paused: true }),
      })
    })

    expect(await screen.findByText('Paused')).toBeInTheDocument()

    act(() => {
      canvasListener!({
        exists: () => true,
        data: () => ({ paused: false }),
      })
    })

    await waitFor(() => expect(screen.queryByText('Paused')).toBeNull())
  })

  it('clears canvas and closes inspector when cleared_at advances', async () => {
    mockDocs.set('pixels/2_2', { x: 2, y: 2, color: '#123456', author_name: 'alice', updated_at: '2026-01-01T00:00:00Z' })
    const { click } = await setup()

    fireEvent.click(screen.getByRole('radio', { name: 'Select' }))
    click()
    expect(await screen.findByTestId('info')).toHaveTextContent('by alice')

    const canvasListener = docListeners.get('state/canvas')
    act(() => {
      canvasListener!({
        exists: () => true,
        data: () => ({ paused: false, cleared_at: '2026-02-01T00:00:00Z' }),
      })
    })

    await waitFor(() => expect(screen.queryByTestId('info')).toBeNull())
  })

  it('inspects a pixel with getDoc and displays details', async () => {
    mockDocs.set('pixels/2_2', {
      x: 2,
      y: 2,
      color: '#123456',
      author_name: 'bob',
      updated_at: { toDate: () => new Date('2026-01-01T12:00:00Z') },
    })

    const { click } = await setup()
    fireEvent.click(screen.getByRole('radio', { name: 'Select' }))
    click()

    expect(await screen.findByTestId('info')).toHaveTextContent('by bob')
    expect(screen.getByTestId('info')).toHaveTextContent('#123456')

    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByTestId('info')).toBeNull()
  })

  it('reports a pixel that was never painted, switching to select on shift-click', async () => {
    const { click } = await setup()
    click({ shiftKey: true })
    expect(await screen.findByTestId('info')).toHaveTextContent('Never painted')
    expect(screen.getByRole('radio', { name: 'Select' })).toBeChecked()
    expect(screen.queryByLabelText('Brush')).toBeNull()

    fireEvent.click(screen.getByRole('radio', { name: 'Draw' }))
    expect(screen.getByLabelText('Brush')).toBeInTheDocument()
  })

  it('shows the Discord profile and hides the panel behind an avatar button', async () => {
    sessionStorage.setItem('pixelwar_token', 'tok')
    replies[DISCORD_ME] = { body: { id: '80351110224678912', username: 'nelly', global_name: 'Nelly', avatar: 'abc' } }
    await setup()

    const avatar = await screen.findByRole('img', { name: 'Nelly' })
    expect(avatar).toHaveAttribute('src', 'https://cdn.discordapp.com/avatars/80351110224678912/abc.png?size=128')
    expect(calls(DISCORD_ME)[0][1].headers.Authorization).toBe('Bearer tok')

    fireEvent.click(screen.getByRole('button', { name: 'Hide Discord panel' }))
    expect(screen.queryByRole('complementary', { name: 'Discord' })).toBeNull()
    const unhide = screen.getByRole('button', { name: 'Show Discord panel' })
    expect(unhide.querySelector('img')).toHaveAttribute('alt', 'Nelly')

    fireEvent.click(unhide)
    expect(screen.getByRole('complementary', { name: 'Discord' })).toBeInTheDocument()
  })

  it('turns the hidden panel into a stats button with the quota and a countdown to its reset', async () => {
    sessionStorage.setItem('pixelwar_token', 'tok')
    replies['/api/pixels'] = { status: 202, body: { accepted: 1, limit: 20, remaining: 19, reset_in_ms: 30000 } }
    const { click } = await setup()
    fireEvent.click(screen.getByRole('button', { name: 'Hide Discord panel' }))
    expect(screen.getByLabelText('Pixels left')).toHaveTextContent('20/20 px')

    // No quota window is known before the first draw.
    expect(screen.queryByLabelText('Quota reset countdown')).toBeNull()
    click()
    await waitFor(() => expect(screen.getByLabelText('Pixels left')).toHaveTextContent('19/20 px'))
    // The window started with that draw: its reset shows while pixels are left, without the limited style.
    const running = await screen.findByLabelText('Quota reset countdown')
    expect(Number(running.textContent!.slice(0, 2))).toBeLessThanOrEqual(30)
    expect(screen.getByRole('button', { name: 'Show Discord panel' })).not.toHaveClass('limited')

    replies['/api/pixels'] = { status: 429, headers: { 'Retry-After': '42' }, body: { limit: 20, retry_after: 42, reset_in_ms: 41250 } }
    click()
    await waitFor(() => expect(screen.getByLabelText('Pixels left')).toHaveTextContent('0/20 px'))
    const countdown = screen.getByLabelText('Quota reset countdown')
    expect(countdown.textContent).toMatch(/^\d{2}:\d{3}:\d{3}$/)
    expect(Number(countdown.textContent!.slice(0, 2))).toBeLessThanOrEqual(41)
    const stats = screen.getByRole('button', { name: 'Show Discord panel' })
    expect(stats).toHaveClass('limited')
    // The outline beats: its strength is fed to the stylesheet every frame.
    const beats = new Set<string>()
    await waitFor(() => {
      beats.add(stats.style.getPropertyValue('--beat'))
      expect(beats.size).toBeGreaterThan(2)
    })
    expect([...beats].every((b) => Number(b) >= 0 && Number(b) <= 1)).toBe(true)

    // Limited: the next click is refused without a request.
    click()
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/rate limited \(retry in \d+s\)/))
    expect(calls('/api/pixels')).toHaveLength(2)
  })

  it('skips the brush pixels you already painted that color, drawing only the others', async () => {
    sessionStorage.setItem('pixelwar_token', 'tok')
    replies[DISCORD_ME] = { body: { id: '80351110224678912', username: 'nelly', avatar: 'abc' } }
    const { click } = await setup()
    await screen.findByRole('img', { name: 'nelly' })
    const mine = (x: number, y: number) => ({ type: 'added' as const, doc: { data: () => ({ x, y, color: '#e50000', author: '80351110224678912', author_name: 'n', updated_at: '2026-01-01T00:00:00Z' }) } })
    act(() => queryListeners.get('0_0_0')!({ docChanges: () => [mine(2, 2), mine(3, 3)] }))
    fireEvent.change(screen.getByLabelText('Brush'), { target: { value: '2' } })
    click()
    await waitFor(() => expect(calls('/api/pixels')).toHaveLength(2))
    expect(calls('/api/pixels').map(([, o]) => JSON.parse(o.body))).toEqual([
      { x: 3, y: 2, color: '#e50000' },
      { x: 2, y: 3, color: '#e50000' },
    ])
  })

  it('does not repaint your own pixel in the same color', async () => {
    sessionStorage.setItem('pixelwar_token', 'tok')
    replies[DISCORD_ME] = { body: { id: '80351110224678912', username: 'nelly', avatar: 'abc' } }
    const { click } = await setup()
    await screen.findByRole('img', { name: 'nelly' })
    const pixel = (color: string, author: string) => ({
      docChanges: () => [{ type: 'added' as const, doc: { data: () => ({ x: 2, y: 2, color, author, author_name: 'n', updated_at: '2026-01-01T00:00:00Z' }) } }],
    })

    act(() => queryListeners.get('0_0_0')!(pixel('#e50000', '80351110224678912')))
    click()
    await new Promise((r) => setTimeout(r, 20))
    expect(calls('/api/pixels')).toHaveLength(0)

    // Someone else painted it the same color since: drawing is allowed again.
    act(() => queryListeners.get('0_0_0')!({ docChanges: () => pixel('#e50000', '1').docChanges().map((c) => ({ ...c, type: 'modified' as const })) }))
    click()
    await waitFor(() => expect(calls('/api/pixels')).toHaveLength(1))
  })

  it('buffers draws and sends them one pixel at a time as the rate limit opens up', async () => {
    sessionStorage.setItem('pixelwar_token', 'tok')
    const ok = (remaining: number, reset: number) => ({ status: 202, body: { accepted: 1, limit: 20, remaining, reset_in_ms: reset } })
    // Refused, then the last pixel of a window, then a fresh window.
    const script = [{ status: 429, body: { limit: 20, retry_after: 1, reset_in_ms: 30 } }, ok(0, 30), ok(19, 30000), ok(18, 30000), ok(17, 30000)]
    fetchMock.mockImplementation(async (url: string) => reply(url === '/api/pixels' ? script.shift()! : {}))
    const { click } = await setup()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Buffer' }))
    fireEvent.change(screen.getByLabelText('Brush'), { target: { value: '2' } })
    colors = []
    click()

    expect(await screen.findByLabelText('Buffered pixels')).toHaveTextContent('4 px buffered')
    // Queued pixels are painted (translucently) in the brush color until sent.
    await waitFor(() => expect(colors).toContain('#e50000'))
    expect(screen.queryByRole('alert')).toBeNull()

    await waitFor(() => expect(screen.queryByLabelText('Buffered pixels')).toBeNull(), { timeout: 2000 })
    const red = '#e50000'
    expect(calls('/api/pixels').map(([, o]) => JSON.parse(o.body))).toEqual([
      { x: 2, y: 2, color: red },
      { x: 2, y: 2, color: red },
      { x: 3, y: 2, color: red },
      { x: 2, y: 3, color: red },
      { x: 3, y: 3, color: red },
    ])
  })

  it('drops the buffer on logout', async () => {
    sessionStorage.setItem('pixelwar_token', 'tok')
    fetchMock.mockImplementation(async (url: string) =>
      reply(String(url).startsWith('/api/') ? { status: 429, body: { limit: 20, retry_after: 60, reset_in_ms: 60000 } } : {}),
    )
    const { click } = await setup()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Buffer' }))
    click()
    expect(await screen.findByLabelText('Buffered pixels')).toHaveTextContent('1 px buffered')
    fireEvent.click(screen.getByRole('button', { name: 'Logout' }))
    expect(screen.queryByLabelText('Buffered pixels')).toBeNull()
  })

  it('cannot hide the Discord panel while logged out, and reopens it on logout', async () => {
    sessionStorage.setItem('pixelwar_token', 'tok')
    await setup()
    fireEvent.click(screen.getByRole('button', { name: 'Hide Discord panel' }))
    // No profile came back: the button still works, without a picture.
    expect(screen.getByRole('button', { name: 'Show Discord panel' }).querySelector('img')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Show Discord panel' }))
    fireEvent.click(screen.getByRole('button', { name: 'Logout' }))
    expect(screen.queryByRole('button', { name: 'Hide Discord panel' })).toBeNull()
    expect(screen.getByRole('complementary', { name: 'Discord' })).toBeInTheDocument()
  })

  it('logs out when Discord rejects the token', async () => {
    sessionStorage.setItem('pixelwar_token', 'stale')
    replies[DISCORD_ME] = { status: 401 }
    await setup()
    expect(await screen.findByRole('alert')).toHaveTextContent('Session expired: please log in again')
    expect(sessionStorage.getItem('pixelwar_token')).toBeNull()
    expect(screen.getByRole('button', { name: /login with discord/i })).toBeInTheDocument()
  })

  it('draws pixel grid lines by default and toggles them off', async () => {
    sizeCanvas(320, 200)
    const { canvas } = await setup()
    await waitFor(() => expect(strokes).toBeGreaterThan(0))

    const toggle = screen.getByRole('checkbox', { name: 'Pixels' })
    expect(toggle).toBeChecked()
    fireEvent.click(toggle)
    const before = strokes
    fireEvent.wheel(canvas, { deltaY: -1 })
    await new Promise((r) => setTimeout(r, 50))
    expect(strokes).toBe(before)
  })

  it('renders never-painted pixels white, or transparent when toggled', async () => {
    sizeCanvas(320, 200)
    const { canvas } = await setup()
    await waitFor(() => expect(colors).toContain('#ffffff'))

    const white = screen.getByRole('checkbox', { name: 'White' })
    expect(white).toBeChecked()
    fireEvent.click(white)
    await new Promise((r) => setTimeout(r, 50))
    colors.length = 0
    fireEvent.wheel(canvas, { deltaY: -1 })
    await new Promise((r) => setTimeout(r, 50))
    expect(colors).not.toContain('#ffffff')
    expect(screen.getByRole('slider', { name: 'Minimap' })).toHaveClass('transparent')
  })

  it('draws the tile and strip grids when toggled on, even zoomed out', async () => {
    sizeCanvas(320, 200)
    const { canvas } = await setup()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Pixels' }))
    expect(screen.getByRole('checkbox', { name: 'Tiles' })).not.toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'Strips' })).not.toBeChecked()
    for (let i = 0; i < 4; i++) fireEvent.wheel(canvas, { deltaY: 1 })
    await new Promise((r) => setTimeout(r, 50))
    const before = strokes

    fireEvent.click(screen.getByRole('checkbox', { name: 'Tiles' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Strips' }))
    await waitFor(() => expect(strokes).toBeGreaterThanOrEqual(before + 2))
  })

  it('blurs everything but the Discord panel while logged out', async () => {
    sessionStorage.setItem('pixelwar_token', 'tok')
    const { container } = await setup()
    const main = container.querySelector('main')!
    expect(main).not.toHaveClass('locked')
    fireEvent.click(screen.getByRole('button', { name: 'Logout' }))
    expect(main).toHaveClass('locked')
    expect(screen.getByRole('complementary', { name: 'Discord' }).closest('.locked .stage, .locked .tools')).toBeNull()
  })

  it('blocks browser zoom so the panels keep their size', async () => {
    await setup()
    const pinch = new WheelEvent('wheel', { deltaY: -1, ctrlKey: true, cancelable: true })
    window.dispatchEvent(pinch)
    expect(pinch.defaultPrevented).toBe(true)
    const key = new KeyboardEvent('keydown', { key: '+', ctrlKey: true, cancelable: true })
    window.dispatchEvent(key)
    expect(key.defaultPrevented).toBe(true)
    const scroll = new WheelEvent('wheel', { deltaY: -1, cancelable: true })
    window.dispatchEvent(scroll)
    expect(scroll.defaultPrevented).toBe(false)
  })

  it('lists live draws in the Discord feed, skipping the initial strip content', async () => {
    sessionStorage.setItem('pixelwar_token', 'tok')
    replies[DISCORD_ME] = { body: { id: '80351110224678912', username: 'nelly', avatar: 'abc' } }
    await setup()
    const listener = queryListeners.get('0_0_0')!
    const snap = (data: Record<string, unknown>) => ({ docChanges: () => [{ type: 'added' as const, doc: { data: () => data } }] })
    act(() => listener(snap({ x: 1, y: 1, color: '#111111', author_name: 'old', author: '1', updated_at: '2026-01-01T00:00:00Z' })))
    act(() => listener(snap({ x: 3, y: 4, color: '#336699', author_name: 'carol', author: '175928847299117063', updated_at: '2026-01-02T00:00:00Z' })))
    await screen.findByRole('img', { name: 'nelly' })
    act(() => listener(snap({ x: 5, y: 6, color: '#ff0000', author_name: 'nelly', author: '80351110224678912', updated_at: '2026-01-03T00:00:00Z' })))

    fireEvent.click(screen.getByRole('tab', { name: 'Draws (2)' }))
    const items = within(screen.getByRole('list', { name: 'Received draws' })).getAllByRole('listitem')
    expect(items).toHaveLength(2)
    expect(items[0]).toHaveTextContent('nelly')
    expect(items[0]).toHaveTextContent('(5, 6)')
    expect(items[0].querySelector('img')).toHaveAttribute('src', 'https://cdn.discordapp.com/avatars/80351110224678912/abc.png?size=128')
    expect(items[1]).toHaveTextContent('carol')
    expect(items[1].querySelector('img')!.getAttribute('src')).toMatch(/embed\/avatars\/\d\.png$/)
    expect(screen.queryByText('old')).toBeNull()

    fireEvent.click(screen.getByRole('tab', { name: 'Profile' }))
    expect(screen.getByRole('button', { name: 'Logout' })).toBeInTheDocument()
  })

  it('lists active players by latest draw, including the logged-in user, and follows a targeted one', async () => {
    sizeCanvas(800, 600)
    sessionStorage.setItem('pixelwar_token', 'tok')
    replies[DISCORD_ME] = { body: { id: '80351110224678912', username: 'nelly', avatar: 'abc' } }
    const { canvas } = await setup()
    const listener = queryListeners.get('0_0_0')!
    const snap = (...rows: Record<string, unknown>[]) => ({ docChanges: () => rows.map((data) => ({ type: 'added' as const, doc: { data: () => data } })) })
    const carol = (x: number, y: number, at: string) => ({ x, y, color: '#336699', author_name: 'carol', author: '175928847299117063', updated_at: at })
    act(() => listener(snap({ x: 1, y: 1, color: '#111111', author_name: 'old', author: '1', updated_at: '2026-01-01T00:00:00Z' })))
    await screen.findByRole('img', { name: 'nelly' })

    fireEvent.click(screen.getByRole('tab', { name: 'Players (1)' }))
    const rows = () => within(screen.getByRole('list', { name: 'Active players' })).getAllByRole('listitem')
    // Before any draw, only the user is listed; draws from before the page opened do not count.
    expect(rows()).toHaveLength(1)
    expect(rows()[0]).toHaveTextContent('nelly (you)')
    expect(rows()[0]).toHaveTextContent('0 px')

    act(() => listener(snap(carol(3, 4, '2026-01-02T00:00:00Z'), carol(4, 4, '2026-01-02T00:00:01Z'))))
    expect(rows().map((r) => r.querySelector('.feed-author')!.textContent)).toEqual(['carol', 'nelly (you)'])
    expect(rows()[0]).toHaveTextContent('2 px')
    expect(rows()[0]).toHaveTextContent(new Date('2026-01-02T00:00:01Z').toLocaleTimeString())

    act(() => listener(snap({ x: 5, y: 6, color: '#ff0000', author_name: 'nelly', author: '80351110224678912', updated_at: '2026-01-03T00:00:00Z' })))
    expect(rows().map((r) => r.querySelector('.feed-author')!.textContent)).toEqual(['nelly (you)', 'carol'])

    // Targeting carol centers the view on her next draw: at x8, the canvas center is her pixel.
    fireEvent.click(screen.getByRole('button', { name: 'Target carol' }))
    expect(screen.getByRole('button', { name: 'Target carol' })).toHaveAttribute('aria-pressed', 'true')
    act(() => listener(snap(carol(200, 100, '2026-01-04T00:00:00Z'), carol(201, 100, '2026-01-04T00:00:01Z'))))
    fireEvent.pointerMove(canvas, { clientX: 400, clientY: 300 })
    expect(screen.getByLabelText('Cursor and zoom')).toHaveTextContent('(201, 100)')

    // Someone else's draw does not move the view.
    act(() => listener(snap({ x: 9, y: 9, color: '#000000', author_name: 'nelly', author: '80351110224678912', updated_at: '2026-01-05T00:00:00Z' })))
    fireEvent.pointerMove(canvas, { clientX: 408, clientY: 300 })
    expect(screen.getByLabelText('Cursor and zoom')).toHaveTextContent('(202, 100)')

    // The hidden panel's button shows the target's picture with a target mark.
    fireEvent.click(screen.getByRole('button', { name: 'Hide Discord panel' }))
    const stats = screen.getByRole('button', { name: 'Show Discord panel' })
    expect(within(stats).getByRole('img', { name: 'Targeting carol' })).toBeInTheDocument()
    expect(within(stats).getByRole('img', { name: 'carol' }).getAttribute('src')).toMatch(/embed\/avatars\/\d\.png$/)

    // Clicking the target again stops following, and the button shows the user again.
    fireEvent.click(stats)
    fireEvent.click(screen.getByRole('tab', { name: 'Players (2)' }))
    fireEvent.click(screen.getByRole('button', { name: 'Target carol' }))
    fireEvent.click(screen.getByRole('button', { name: 'Hide Discord panel' }))
    expect(screen.queryByRole('img', { name: /Targeting/ })).toBeNull()
    expect(screen.getByRole('img', { name: 'nelly' })).toBeInTheDocument()
  })

  it('lets a user target themselves, and marks a target without a picture', async () => {
    sizeCanvas(800, 600)
    sessionStorage.setItem('pixelwar_token', 'tok')
    replies[DISCORD_ME] = { body: { id: '80351110224678912', username: 'nelly', avatar: 'abc' } }
    const { canvas } = await setup()
    const listener = queryListeners.get('0_0_0')!
    const snap = (data: Record<string, unknown>) => ({ docChanges: () => [{ type: 'added' as const, doc: { data: () => data } }] })
    act(() => listener(snap({ x: 1, y: 1, color: '#111111', author_name: 'old', author: '1' })))
    await screen.findByRole('img', { name: 'nelly' })
    fireEvent.click(screen.getByRole('tab', { name: 'Players (1)' }))
    fireEvent.click(screen.getByRole('button', { name: 'Target nelly' }))
    act(() => listener(snap({ x: 300, y: 50, color: '#ff0000', author_name: 'nelly', author: '80351110224678912', updated_at: '2026-01-03T00:00:00Z' })))
    fireEvent.pointerMove(canvas, { clientX: 400, clientY: 300 })
    expect(screen.getByLabelText('Cursor and zoom')).toHaveTextContent('(300, 50)')

    act(() => listener(snap({ x: 2, y: 2, color: '#000000', author_name: 'ghost', updated_at: '2026-01-04T00:00:00Z' })))
    fireEvent.click(screen.getByRole('button', { name: 'Target ghost' }))
    fireEvent.click(screen.getByRole('button', { name: 'Hide Discord panel' }))
    const stats = screen.getByRole('button', { name: 'Show Discord panel' })
    expect(within(stats).getByRole('img', { name: 'Targeting ghost' })).toBeInTheDocument()
    expect(stats.querySelector('.avatar-empty')).not.toBeNull()
  })

  it('shows an empty players list while logged out', async () => {
    await setup()
    fireEvent.click(screen.getByRole('tab', { name: 'Players' }))
    expect(screen.getByText('Players who draw in view show up here.')).toBeInTheDocument()
  })

  it('keeps the received draws and active players across a page refresh', async () => {
    sessionStorage.setItem('pixelwar_token', 'tok')
    replies[DISCORD_ME] = { body: { id: '80351110224678912', username: 'nelly', avatar: 'abc' } }
    const snap = (data: Record<string, unknown>) => ({ docChanges: () => [{ type: 'added' as const, doc: { data: () => data } }] })
    const carol = (x: number, at: string) => ({ x, y: 4, color: '#336699', author_name: 'carol', author: '175928847299117063', updated_at: at })
    const first = await setup()
    act(() => queryListeners.get('0_0_0')!(snap({ x: 1, y: 1, color: '#111111', author_name: 'old', author: '1' })))
    act(() => queryListeners.get('0_0_0')!(snap(carol(3, '2026-01-02T00:00:00Z'))))
    act(() => queryListeners.get('0_0_0')!(snap(carol(4, '2026-01-02T00:00:01Z'))))
    first.unmount()

    await setup()
    act(() => queryListeners.get('0_0_0')!(snap({ x: 1, y: 1, color: '#111111', author_name: 'old', author: '1' })))
    await screen.findByRole('img', { name: 'nelly' })
    fireEvent.click(screen.getByRole('tab', { name: 'Draws (2)' }))

    // New draws arrive on top of the restored ones.
    act(() => queryListeners.get('0_0_0')!(snap(carol(5, '2026-01-02T00:00:02Z'))))
    const items = within(screen.getByRole('list', { name: 'Received draws' })).getAllByRole('listitem')
    expect(items.map((i) => i.textContent!.match(/\((\d+), 4\)/)![1])).toEqual(['5', '4', '3'])

    fireEvent.click(screen.getByRole('tab', { name: 'Players (2)' }))
    const carolRow = within(screen.getByRole('list', { name: 'Active players' })).getAllByRole('listitem')[0]
    expect(carolRow).toHaveTextContent('carol')
    expect(carolRow).toHaveTextContent('3 px')
  })

  it('pops a bubble for live draws only while the Discord panel is hidden', async () => {
    sessionStorage.setItem('pixelwar_token', 'tok')
    replies[DISCORD_ME] = { body: { id: '80351110224678912', username: 'nelly', avatar: 'abc' } }
    await setup()
    const listener = queryListeners.get('0_0_0')!
    const snap = (data: Record<string, unknown>) => ({ docChanges: () => [{ type: 'added' as const, doc: { data: () => data } }] })
    act(() => listener(snap({ x: 1, y: 1, color: '#111111', author_name: 'old', author: '1' })))
    await screen.findByRole('img', { name: 'nelly' })

    act(() => listener(snap({ x: 2, y: 2, color: '#222222', author_name: 'early', author: '1' })))
    expect(screen.queryByRole('list', { name: 'New draws' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Hide Discord panel' }))
    // Draws from before the panel was hidden do not pop.
    expect(screen.queryByRole('list', { name: 'New draws' })).toBeNull()

    vi.useFakeTimers({ shouldAdvanceTime: true })
    act(() => listener(snap({ x: 5, y: 6, color: '#ff0000', author_name: 'nelly', author: '80351110224678912', updated_at: '2026-01-03T10:20:30Z' })))
    const bubble = within(screen.getByRole('list', { name: 'New draws' })).getByRole('listitem')
    expect(bubble).toHaveTextContent('nelly')
    expect(bubble).toHaveTextContent('(5, 6)')
    expect(bubble.querySelector('time')).toHaveAttribute('datetime', '2026-01-03T10:20:30Z')
    expect(bubble).toHaveTextContent(new Date('2026-01-03T10:20:30Z').toLocaleTimeString())
    expect(bubble.querySelector('img')).toHaveAttribute('src', 'https://cdn.discordapp.com/avatars/80351110224678912/abc.png?size=128')
    expect(bubble.querySelector('.bubble-swatch')).toHaveAttribute('title', '#ff0000')

    act(() => vi.advanceTimersByTime(4000))
    expect(screen.queryByRole('list', { name: 'New draws' })).toBeNull()
    vi.useRealTimers()
  })

  it('lets the grid be dragged fully off screen', async () => {
    const { canvas } = await setup()
    fireEvent.pointerDown(canvas, { clientX: 0, clientY: 0, pointerId: 1 })
    fireEvent.pointerMove(canvas, { clientX: 500, clientY: 500, pointerId: 1 })
    fireEvent.pointerUp(canvas, { clientX: 500, clientY: 500, pointerId: 1 })
    fireEvent.pointerMove(canvas, { clientX: 10, clientY: 10 })
    // The point under the cursor is now left of and above the grid.
    expect(screen.getByLabelText('Cursor and zoom')).toHaveTextContent('—')
  })

  it('updates canvas when live pixel changes arrive via a strip listener', async () => {
    await setup()
    const tile0Listener = queryListeners.get('0_0_0')
    expect(tile0Listener).toBeDefined()

    act(() => {
      tile0Listener!({
        docChanges: () => [
          {
            type: 'added',
            doc: {
              data: () => ({
                x: 0,
                y: 0,
                color: '#336699',
                author_name: 'carol',
                updated_at: '2026-01-01T00:00:00Z',
              }),
            },
          },
        ],
      })
    })

    await waitFor(() => expect(colors).toContain('#336699'))
  })

  it('previews the hovered pixels translucently: the brush color in draw mode, gray in select mode', async () => {
    const { canvas } = await setup()
    fireEvent.click(screen.getByRole('button', { name: 'Color blue' }))
    colors = []
    fireEvent.pointerMove(canvas, { clientX: 40, clientY: 16 })
    await waitFor(() => expect(colors).toContain('#0083c7'))

    fireEvent.click(screen.getByRole('radio', { name: 'Select' }))
    colors = []
    fireEvent.pointerMove(canvas, { clientX: 48, clientY: 16 })
    await waitFor(() => expect(colors).toContain('#808080'))
    expect(colors).not.toContain('#0083c7')

    colors = []
    fireEvent.pointerLeave(canvas)
    await new Promise((r) => setTimeout(r, 50))
    expect(colors).not.toContain('#808080')
  })

  it('pans on drag without drawing and shows hover cell', async () => {
    const { canvas } = await setup()
    fireEvent.pointerMove(canvas, { clientX: 40, clientY: 16 })
    expect(screen.getByText(/\(5, 2\)/)).toBeInTheDocument()

    fireEvent.pointerDown(canvas, { clientX: 100, clientY: 100, pointerId: 1 })
    fireEvent.pointerMove(canvas, { clientX: 20, clientY: 20, pointerId: 1 })
    fireEvent.pointerUp(canvas, { clientX: 20, clientY: 20, pointerId: 1 })
    expect(calls('/api/pixels')).toHaveLength(0)

    fireEvent.pointerLeave(canvas)
    expect(screen.getByText(/—/)).toBeInTheDocument()
  })

  it('zooms with the wheel', async () => {
    const { canvas } = await setup()
    fireEvent.wheel(canvas, { deltaY: -1, clientX: 10, clientY: 10 })
    expect(await screen.findByText(/x10\.0/)).toBeInTheDocument()

    fireEvent.wheel(canvas, { deltaY: 1, clientX: 10, clientY: 10 })
    expect(await screen.findByText(/x8\.0/)).toBeInTheDocument()
  })

  it('pinch-zooms with two fingers without drawing', async () => {
    sessionStorage.setItem('pixelwar_token', 'tok')
    const { canvas } = await setup()
    const touch = { pointerType: 'touch' }
    fireEvent.pointerDown(canvas, { clientX: 100, clientY: 100, pointerId: 1, ...touch })
    fireEvent.pointerDown(canvas, { clientX: 120, clientY: 100, pointerId: 2, ...touch })
    fireEvent.pointerMove(canvas, { clientX: 140, clientY: 100, pointerId: 2, ...touch })
    expect(await screen.findByText(/x16\.0/)).toBeInTheDocument()

    fireEvent.pointerUp(canvas, { clientX: 140, clientY: 100, pointerId: 2, ...touch })
    fireEvent.pointerUp(canvas, { clientX: 100, clientY: 100, pointerId: 1, ...touch })
    await new Promise((r) => setTimeout(r, 20))
    expect(calls('/api/pixels')).toHaveLength(0)
  })

  it('listens to all 8 strips of a fully live tile without a one-shot load', async () => {
    await setup()
    expect([...queryListeners.keys()].sort()).toEqual(['0_0_0', '0_0_1', '0_0_2', '0_0_3', '0_0_4', '0_0_5', '0_0_6', '0_0_7'])
    expect(tileLoads).toEqual([])
  })

  it('zoomed out past 16 tiles, loads tiles once and drops live strips after a delay', async () => {
    sizeCanvas(1280, 800)
    tileDocs.set('4_3', [{ x: 1100, y: 800, color: '#abcdef', author_name: 'dan', updated_at: '2026-01-01T00:00:00Z' }])
    const { canvas } = await setup()
    // x0.5: about 54 tiles in view, past the 16 that get live strips but few enough to load.
    for (let i = 0; i < 12; i++) fireEvent.wheel(canvas, { deltaY: 1, clientX: 0, clientY: 0 })
    expect(await screen.findByText(/x0\.5/)).toBeInTheDocument()

    await waitFor(() => expect(colors).toContain('#abcdef'))
    expect(tileLoads.filter((t) => t === '4_3')).toHaveLength(1)
    // Unsubscribing waits 2 s, so a zoom wobble does not re-read whole strips.
    expect(queryListeners.size).toBeGreaterThan(0)
    await waitFor(() => expect(queryListeners.size).toBe(0), { timeout: 3000 })
  })

  it('zooms out to x0.1 and stops loading tiles once more are in view than the cache holds', async () => {
    sizeCanvas(1280, 800)
    const { canvas } = await setup()
    for (let i = 0; i < 30; i++) fireEvent.wheel(canvas, { deltaY: 1, clientX: 0, clientY: 0 })
    expect(await screen.findByText(/x0\.1/)).toBeInTheDocument()
    const loads = tileLoads.length
    fireEvent.pointerDown(canvas, { clientX: 0, clientY: 0, pointerId: 1 })
    fireEvent.pointerMove(canvas, { clientX: 50, clientY: 50, pointerId: 1 })
    fireEvent.pointerUp(canvas, { clientX: 50, clientY: 50, pointerId: 1 })
    await new Promise((r) => setTimeout(r, 50))
    expect(tileLoads.length).toBe(loads)
    expect(loads).toBeLessThanOrEqual(200)
  })

  it('builds the minimap from each tile corner and moves the view from it', async () => {
    mockDocs.set('pixels/256_512', { x: 256, y: 512, color: '#123456' })
    sizeCanvas(800, 600)
    await setup()
    await waitFor(() => expect(colors).toContain('#123456'))
    // 40 × 40 tiles, 30 ids per `in` query.
    expect(cornerLoads).toHaveLength(54)
    expect(cornerLoads.flat()).toContain('256_512')
    expect(cornerLoads.flat()).toHaveLength(1600)

    const minimap = screen.getByRole('slider', { name: 'Minimap' })
    expect(minimap.previousElementSibling).toBe(screen.getByRole('status', { name: 'Cursor and zoom' }))
    vi.spyOn(minimap, 'getBoundingClientRect').mockReturnValue({
      left: 0, top: 0, width: 160, height: 160, right: 160, bottom: 160, x: 0, y: 0, toJSON: () => ({}),
    })
    // The minimap's center is the grid's center: (5000, 5000) lands in the middle of the 800×600 canvas at x8.
    fireEvent.pointerDown(minimap, { clientX: 80, clientY: 80, pointerId: 1 })
    fireEvent.pointerUp(minimap, { clientX: 80, clientY: 80, pointerId: 1 })
    const highlight = minimap.querySelector<HTMLElement>('.minimap-view')!
    expect(parseFloat(highlight.style.left)).toBeCloseTo((5000 - 50) * 0.016)
    expect(parseFloat(highlight.style.top)).toBeCloseTo((5000 - 37.5) * 0.016)
    // 100 cells would be 1.6px: the highlight is kept at least 2px wide so it stays visible.
    expect(highlight.style.width).toBe('2px')
  })

  it('pages a tile load past 10000 pixels', async () => {
    sizeCanvas(1280, 800)
    tileDocs.set('4_3', Array.from({ length: 10000 }, (_, i) => ({ x: 1024 + (i % 256), y: 768 + Math.floor(i / 256), color: '#010203' })))
    const { canvas } = await setup()
    for (let i = 0; i < 12; i++) fireEvent.wheel(canvas, { deltaY: 1, clientX: 0, clientY: 0 })
    await waitFor(() => expect(tileLoads.filter((t) => t === '4_3')).toHaveLength(2))
  })

  it('reloads a fully live tile with a one-shot query when its strip listener fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    tileDocs.set('0_0', [{ x: 3, y: 3, color: '#fedcba', updated_at: '2026-01-01T00:00:00Z' }])
    await setup()
    expect(tileLoads).toEqual([])
    act(() => queryErrors.get('0_0_0')!({ code: 'failed-precondition', message: 'The query requires an index' }))
    await waitFor(() => expect(colors).toContain('#fedcba'))
    expect(tileLoads).toEqual(['0_0'])
    expect(queryListeners.has('0_0_0')).toBe(false)
  })

  it('targets the gateway typed in the dev API box and remembers it', async () => {
    sessionStorage.setItem('pixelwar_token', 'token_123')
    const { click, unmount } = await setup()
    fireEvent.change(screen.getByLabelText('API gateway'), { target: { value: 'https://gw.example.dev/' } })
    click()
    await waitFor(() => expect(calls('https://gw.example.dev/api/pixels')).toHaveLength(1))
    expect(localStorage.getItem('pixelwar_api_base')).toBe('https://gw.example.dev')

    unmount()
    sessionStorage.clear()
    await setup()
    expect(screen.getByLabelText('API gateway')).toHaveValue('https://gw.example.dev')
    expect(screen.getByRole('button', { name: /login with discord/i })).toHaveAttribute('href', 'https://gw.example.dev/api/auth/login')
  })

  it('ignores a non-http API base and keeps the last valid one stored', async () => {
    localStorage.setItem('pixelwar_api_base', 'https://gw.example.dev')
    await setup()
    fireEvent.change(screen.getByLabelText('API gateway'), { target: { value: 'javascript:alert(1)' } })
    expect(localStorage.getItem('pixelwar_api_base')).toBe('https://gw.example.dev')
    expect(screen.getByRole('button', { name: /login with discord/i })).toHaveAttribute('href', '/api/auth/login')
  })

  it('offers the prod Firestore switch only when prod is configured', async () => {
    const setTarget = vi.fn()
    const { unmount } = await setup()
    expect(screen.queryByLabelText('Prod Firestore')).toBeNull()
    unmount()

    render(<App firestore={{ target: 'local', prodAvailable: true, setTarget }} />)
    const toggle = screen.getByLabelText('Prod Firestore')
    expect(toggle).not.toBeChecked()
    fireEvent.click(toggle)
    expect(setTarget).toHaveBeenCalledWith('prod')
  })

  it('logs in with a token pasted in the dev field and draws with it', async () => {
    const { click } = await setup()
    fireEvent.change(screen.getByLabelText('Paste token'), { target: { value: '  prod_token  ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Use' }))

    expect(await screen.findByText('Logged in')).toBeInTheDocument()
    expect(sessionStorage.getItem('pixelwar_token')).toBe('prod_token')
    expect(screen.queryByLabelText('Paste token')).toBeNull()

    click()
    await waitFor(() => expect(calls('/api/pixels')).toHaveLength(1))
    expect(calls('/api/pixels')[0][1].headers.Authorization).toBe('Bearer prod_token')
  })

  it('ignores an empty pasted token', async () => {
    await setup()
    fireEvent.click(screen.getByRole('button', { name: 'Use' }))
    expect(screen.queryByText('Logged in')).toBeNull()
    expect(sessionStorage.getItem('pixelwar_token')).toBeNull()
  })

  it('shows how to get a token and copies the console command', async () => {
    const writeText = vi.fn(async () => {})
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    await setup()
    expect(screen.queryByRole('note')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'How to get a token' }))
    expect(screen.getByRole('note')).toHaveTextContent("sessionStorage.getItem('pixelwar_token')")

    fireEvent.click(screen.getByRole('button', { name: 'Copy' }))
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument()
    expect(writeText).toHaveBeenCalledWith("sessionStorage.getItem('pixelwar_token')")

    fireEvent.click(screen.getByRole('button', { name: 'How to get a token' }))
    expect(screen.queryByRole('note')).toBeNull()
  })
})
