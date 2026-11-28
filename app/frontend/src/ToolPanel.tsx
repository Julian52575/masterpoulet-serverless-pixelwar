import type { Pixel } from './tiles'
import { SHAPES, type Brush, type Shape } from './shapes'
import { IMAGE_ACCEPT } from './image'

export type Mode = 'draw' | 'select'
export type Info = { x: number; y: number; pixel?: Pixel }
export type Grids = { pixels: boolean; strips: boolean; tiles: boolean }
// `name` is the loaded file; `scales` is true for an SVG, which follows the brush size.
export type ImageTool = { on: boolean; name?: string; scales: boolean }

const SHAPE_ICONS: Record<Shape, string> = { square: '■', rectangle: '▬', circle: '●', star: '★', crescent: '☾' }

const GRID_LABELS: Record<keyof Grids, string> = { pixels: 'Pixels', strips: 'Strips', tiles: 'Tiles' }

const formatDate = (iso?: string) => (iso ? new Date(iso).toLocaleString() : '')

export function ToolPanel({
  mode,
  onMode,
  palette,
  color,
  onColor,
  brush,
  maxBrush,
  onBrush,
  info,
  onCloseInfo,
  grids,
  onGrids,
  transparent,
  onTransparent,
  buffered,
  onBuffered,
  image,
  onImage,
  onImageFile,
}: {
  mode: Mode
  onMode: (mode: Mode) => void
  palette: Record<string, string>
  color: string
  onColor: (color: string) => void
  brush: Brush
  maxBrush: number
  onBrush: (brush: Brush) => void
  info: Info | null
  onCloseInfo: () => void
  grids: Grids
  onGrids: (grids: Grids) => void
  transparent: boolean
  onTransparent: (on: boolean) => void
  buffered: boolean
  onBuffered: (on: boolean) => void
  image: ImageTool
  onImage: (on: boolean) => void
  onImageFile: (file: File) => void
}) {
  const clamp = (value: string) => Math.min(maxBrush, Math.max(1, Math.floor(Number(value)) || 1))
  return (
    <aside className="panel tools" aria-label="Tools">
      <fieldset className="modes">
        <legend className="sr-only">Mode</legend>
        {(['draw', 'select'] as const).map((m) => (
          <label key={m} className={mode === m ? 'mode active' : 'mode'}>
            <input type="radio" name="mode" value={m} checked={mode === m} onChange={() => onMode(m)} />
            {m === 'draw' ? 'Draw' : 'Select'}
          </label>
        ))}
      </fieldset>

      {mode === 'draw' ? (
        <section className="tool-body">
          <div className="swatches">
            {Object.entries(palette).map(([name, c]) => (
              <button
                key={name}
                type="button"
                aria-label={`Color ${name}`}
                aria-pressed={c === color}
                title={name}
                onClick={() => onColor(c)}
                className="swatch"
                style={{ background: c }}
              />
            ))}
          </div>
          <label className="field">
            Custom
            <input aria-label="Custom color" type="color" value={color} onChange={(e) => onColor(e.target.value)} />
          </label>
          <div className="shapes" role="group" aria-label="Brush shape">
            {SHAPES.map((sh) => (
              <button
                key={sh}
                type="button"
                aria-label={`Shape ${sh}`}
                aria-pressed={!image.on && brush.shape === sh}
                title={sh}
                onClick={() => {
                  onImage(false)
                  onBrush({ ...brush, shape: sh })
                }}
                className="shape"
              >
                {SHAPE_ICONS[sh]}
              </button>
            ))}
            <button
              type="button"
              aria-label="Shape image"
              aria-pressed={image.on}
              title="image"
              onClick={() => onImage(true)}
              className="shape"
            >
              🖼
            </button>
          </div>
          {image.on && (
            <label className="field image-field" title={image.name}>
              {image.name ?? 'PNG, JPG or SVG'}
              <input
                aria-label="Image file"
                type="file"
                accept={IMAGE_ACCEPT}
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  if (file) onImageFile(file)
                  // Lets the same file be picked again after it was edited.
                  e.target.value = ''
                }}
              />
            </label>
          )}
          {(!image.on || image.scales) && (
            <label className="field">
              {!image.on && brush.shape === 'rectangle' ? 'Width' : 'Brush'}
              <input
                aria-label="Brush"
                type="number"
                min={1}
                max={maxBrush}
                value={brush.size}
                onChange={(e) => onBrush({ ...brush, size: clamp(e.target.value) })}
              />
            </label>
          )}
          {!image.on && brush.shape === 'rectangle' && (
            <label className="field">
              Height
              <input
                type="number"
                min={1}
                max={maxBrush}
                value={brush.height}
                onChange={(e) => onBrush({ ...brush, height: clamp(e.target.value) })}
              />
            </label>
          )}
          {!image.on && (
            <label className="check">
              <input type="checkbox" checked={brush.outline} onChange={(e) => onBrush({ ...brush, outline: e.target.checked })} />
              Outline
            </label>
          )}
          <label className="check" title="Queue draws and send them as the rate limit allows">
            <input type="checkbox" checked={buffered} onChange={(e) => onBuffered(e.target.checked)} />
            Buffer
          </label>
        </section>
      ) : (
        <section className="tool-body">
          {info ? (
            <div data-testid="info" className="info">
              <div className="info-coords">
                ({info.x}, {info.y})
              </div>
              {info.pixel ? (
                <>
                  <span className="info-swatch" style={{ background: info.pixel.color }} />
                  <div>{info.pixel.color}</div>
                  <div>by {info.pixel.author}</div>
                  <div className="muted">{formatDate(info.pixel.updatedAt)}</div>
                </>
              ) : (
                <div className="muted">Never painted</div>
              )}
              <button type="button" onClick={onCloseInfo}>
                Close
              </button>
            </div>
          ) : (
            <p className="muted">Click a pixel to see who painted it.</p>
          )}
        </section>
      )}

      <fieldset className="toggles unpainted" title="Uncheck to show never-painted pixels as transparent">
        <legend className="dev-title">Unpainted</legend>
        <label className="check">
          <input type="checkbox" checked={!transparent} onChange={(e) => onTransparent(!e.target.checked)} />
          White
        </label>
      </fieldset>

      <fieldset className="toggles grids">
        <legend className="dev-title">Grids</legend>
        {(Object.keys(GRID_LABELS) as (keyof Grids)[]).map((k) => (
          <label key={k} className="check">
            <input type="checkbox" checked={grids[k]} onChange={(e) => onGrids({ ...grids, [k]: e.target.checked })} />
            {GRID_LABELS[k]}
          </label>
        ))}
      </fieldset>
    </aside>
  )
}
