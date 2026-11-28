import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'

export const MIN_THUMB_PX = 24

export type Thumb = { pos: number; len: number; max: number }

// Classic scrollbar mapping: the thumb's travel spans grid offsets 0..total-visible.
export function thumbFor(start: number, visible: number, total: number, track: number): Thumb {
  const len = Math.min(track, Math.max(MIN_THUMB_PX, (visible / total) * track))
  const range = total - visible
  const max = range > 0 ? range : 0
  const pos = max > 0 ? (Math.min(max, Math.max(0, start)) / max) * (track - len) : 0
  return { pos, len, max }
}

const clamp = (n: number, max: number) => Math.min(max, Math.max(0, n))

type Props = {
  axis: 'x' | 'y'
  /** View origin, in cells, at the canvas edge. */
  offset: number
  scale: number
  total: number
  onScroll: (offset: number) => void
  className?: string
}

/**
 * The track only spans the canvas area the panels leave uncovered, so it measures
 * itself to know which cells it shows instead of assuming the full canvas width.
 */
export function Scrollbar({ axis, offset, scale, total, onScroll, className }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const [rect, setRect] = useState({ start: 0, size: 0 })
  const drag = useRef<{ client: number; start: number } | null>(null)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () => {
      const r = el.getBoundingClientRect()
      setRect(axis === 'x' ? { start: r.left, size: r.width } : { start: r.top, size: r.height })
    }
    measure()
    window.addEventListener('resize', measure)
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    ro?.observe(el)
    return () => {
      window.removeEventListener('resize', measure)
      ro?.disconnect()
    }
  }, [axis])

  const visible = rect.size / scale
  const start = offset + rect.start / scale
  const thumb = thumbFor(start, visible, total, rect.size)
  const setStart = (s: number) => onScroll(clamp(s, thumb.max) - rect.start / scale)
  const client = (e: PointerEvent) => (axis === 'x' ? e.clientX : e.clientY)

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    e.stopPropagation()
    e.currentTarget.setPointerCapture?.(e.pointerId)
    let s = start
    const local = client(e) - rect.start
    // Outside the thumb: jump so the view is centered on the clicked spot, then keep dragging from there.
    if (local < thumb.pos || local > thumb.pos + thumb.len) {
      s = clamp((local / rect.size) * total - visible / 2, thumb.max)
      setStart(s)
    }
    drag.current = { client: client(e), start: s }
  }

  const onPointerMove = (e: PointerEvent) => {
    const d = drag.current
    const travel = rect.size - thumb.len
    if (!d || travel <= 0) return
    setStart(d.start + ((client(e) - d.client) * thumb.max) / travel)
  }

  const onKeyDown = (e: KeyboardEvent) => {
    const back = axis === 'x' ? 'ArrowLeft' : 'ArrowUp'
    const fwd = axis === 'x' ? 'ArrowRight' : 'ArrowDown'
    const step: Record<string, number> = {
      [back]: start - visible / 10,
      [fwd]: start + visible / 10,
      PageUp: start - visible,
      PageDown: start + visible,
      Home: 0,
      End: thumb.max,
    }
    if (!(e.key in step)) return
    e.preventDefault()
    setStart(step[e.key])
  }

  return (
    <div
      ref={ref}
      className={`scrollbar scrollbar-${axis}${className ? ` ${className}` : ''}`}
      role="scrollbar"
      aria-orientation={axis === 'x' ? 'horizontal' : 'vertical'}
      aria-label={axis === 'x' ? 'Scroll horizontally' : 'Scroll vertically'}
      aria-valuemin={0}
      aria-valuemax={Math.round(thumb.max)}
      aria-valuenow={Math.round(clamp(start, thumb.max))}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={() => (drag.current = null)}
      onPointerCancel={() => (drag.current = null)}
      onKeyDown={onKeyDown}
    >
      <div
        className="scrollbar-thumb"
        style={axis === 'x' ? { left: thumb.pos, width: thumb.len } : { top: thumb.pos, height: thumb.len }}
      />
    </div>
  )
}
