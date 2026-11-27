import type { Pixel } from './tiles'

export type Mode = 'draw' | 'select'
export type Info = { x: number; y: number; pixel?: Pixel }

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
  grid,
  onGrid,
}: {
  mode: Mode
  onMode: (mode: Mode) => void
  palette: Record<string, string>
  color: string
  onColor: (color: string) => void
  brush: number
  maxBrush: number
  onBrush: (size: number) => void
  info: Info | null
  onCloseInfo: () => void
  grid: boolean
  onGrid: (on: boolean) => void
}) {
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
          <label className="field">
            Brush
            <input
              type="number"
              min={1}
              max={maxBrush}
              value={brush}
              onChange={(e) => onBrush(Math.min(maxBrush, Math.max(1, Number(e.target.value) || 1)))}
            />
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

      <label className="check grid-toggle">
        <input type="checkbox" checked={grid} onChange={(e) => onGrid(e.target.checked)} />
        Grid
      </label>
    </aside>
  )
}
