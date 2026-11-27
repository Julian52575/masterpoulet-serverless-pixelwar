import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'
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
let mockDocs: Map<string, Record<string, unknown>>
let tileDocs: Map<string, Record<string, unknown>[]>
let tileLoads: string[]
let colors: string[]
let strokes: number
let fetchMock: ReturnType<typeof vi.fn>
let replies: Record<string, { status?: number; headers?: Record<string, string>; body?: unknown }>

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
      else docListeners.set(target.path, onNext as DocCallback)
      return () => {
        if (key) queryListeners.delete(key)
        else docListeners.delete(target.path)
      }
    },
    getDocs: async (target: { tile: string; after: boolean }) => {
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
  mockDocs = new Map()
  tileDocs = new Map()
  tileLoads = []
  colors = []
  strokes = 0
  replies = {}
  sessionStorage.clear()
  localStorage.clear()
  window.location.hash = ''

  fetchMock = vi.fn(async (url: string) => reply(replies[url] ?? {}))
  vi.stubGlobal('fetch', fetchMock)
  HTMLCanvasElement.prototype.getContext = vi.fn().mockReturnValue({
    fillRect() {},
    clearRect() {},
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
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  delete (HTMLCanvasElement.prototype as { clientWidth?: number }).clientWidth
  delete (HTMLCanvasElement.prototype as { clientHeight?: number }).clientHeight
})

const sizeCanvas = (width: number, height: number) => {
  Object.defineProperty(HTMLCanvasElement.prototype, 'clientWidth', { configurable: true, get: () => width })
  Object.defineProperty(HTMLCanvasElement.prototype, 'clientHeight', { configurable: true, get: () => height })
}

const DISCORD_ME = 'https://discord.com/api/v10/users/@me'

const calls = (prefix: string) => fetchMock.mock.calls.filter(([u]) => String(u).startsWith(prefix))

async function setup() {
  const utils = render(<App />)
  const canvas = utils.container.querySelector('canvas')!
  const click = (opts: object = {}) => {
    fireEvent.pointerDown(canvas, { clientX: 20, clientY: 20, pointerId: 1 })
    fireEvent.pointerUp(canvas, { clientX: 20, clientY: 20, pointerId: 1, ...opts })
  }
  return { canvas, click, ...utils }
}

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

  it('logs out and clears session token', async () => {
    sessionStorage.setItem('pixelwar_token', 'my_token')
    await setup()
    expect(screen.getByText('Logged in')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Logout' }))
    expect(screen.queryByText('Logged in')).toBeNull()
    expect(sessionStorage.getItem('pixelwar_token')).toBeNull()
    expect(screen.getByRole('button', { name: /login with discord/i })).toBeInTheDocument()
  })

  it('uses the brush endpoint when brush size is greater than 1', async () => {
    sessionStorage.setItem('pixelwar_token', 'token_123')
    const { click } = await setup()

    fireEvent.change(screen.getByLabelText('Brush'), { target: { value: '4' } })
    fireEvent.click(screen.getByLabelText('Color blue'))
    click()

    await waitFor(() => expect(calls('/api/brush')).toHaveLength(1))
    const body = JSON.parse(calls('/api/brush')[0][1].body)
    expect(body).toEqual({ x: 2, y: 2, color: '#0083c7', size: 4 })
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

    const toggle = screen.getByRole('checkbox', { name: 'Grid' })
    expect(toggle).toBeChecked()
    fireEvent.click(toggle)
    const before = strokes
    fireEvent.wheel(canvas, { deltaY: -1 })
    await new Promise((r) => setTimeout(r, 50))
    expect(strokes).toBe(before)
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

  it('listens to all 8 strips of a fully live tile without a one-shot load', async () => {
    await setup()
    expect([...queryListeners.keys()].sort()).toEqual(['0_0_0', '0_0_1', '0_0_2', '0_0_3', '0_0_4', '0_0_5', '0_0_6', '0_0_7'])
    expect(tileLoads).toEqual([])
  })

  it('zoomed out past 16 tiles, loads tiles once and drops live strips after a delay', async () => {
    sizeCanvas(1280, 800)
    // The view starts right of the Discord panel, so tile 4 is the last column in view.
    tileDocs.set('4_3', [{ x: 1100, y: 800, color: '#abcdef', author_name: 'dan', updated_at: '2026-01-01T00:00:00Z' }])
    const { canvas } = await setup()
    for (let i = 0; i < 12; i++) fireEvent.wheel(canvas, { deltaY: 1, clientX: 0, clientY: 0 })
    expect(await screen.findByText(/x1\.0/)).toBeInTheDocument()

    await waitFor(() => expect(colors).toContain('#abcdef'))
    expect(tileLoads.filter((t) => t === '4_3')).toHaveLength(1)
    // Unsubscribing waits 2 s, so a zoom wobble does not re-read whole strips.
    expect(queryListeners.size).toBeGreaterThan(0)
    await waitFor(() => expect(queryListeners.size).toBe(0), { timeout: 3000 })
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
    expect(localStorage.getItem('pixelwar_api_base')).toBe('https://gw.example.dev/')

    unmount()
    sessionStorage.clear()
    await setup()
    expect(screen.getByLabelText('API gateway')).toHaveValue('https://gw.example.dev/')
    expect(screen.getByRole('button', { name: /login with discord/i })).toHaveAttribute('href', 'https://gw.example.dev/api/auth/login')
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
