import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { MIN_THUMB_PX, Scrollbar, thumbFor } from './Scrollbar'

describe('thumbFor', () => {
  it('sizes the thumb by the visible share and places it by the offset', () => {
    expect(thumbFor(0, 100, 1000, 500)).toEqual({ pos: 0, len: 50, max: 900 })
    expect(thumbFor(900, 100, 1000, 500)).toEqual({ pos: 450, len: 50, max: 900 })
    expect(thumbFor(450, 100, 1000, 500).pos).toBe(225)
  })

  it('keeps the thumb inside the track when the view is off the grid', () => {
    expect(thumbFor(-50, 100, 1000, 500).pos).toBe(0)
    expect(thumbFor(5000, 100, 1000, 500).pos).toBe(450)
  })

  it('never shrinks the thumb below a grabbable size, nor grows it past the track', () => {
    expect(thumbFor(0, 1, 10000, 500).len).toBe(MIN_THUMB_PX)
    expect(thumbFor(0, 2000, 1000, 500)).toEqual({ pos: 0, len: 500, max: 0 })
  })
})

describe('Scrollbar', () => {
  afterEach(() => vi.restoreAllMocks())

  // Track at x=100..600 at scale 5: it shows 100 cells of a 1000-cell grid.
  const setup = (offset: number) => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      left: 100, top: 0, width: 500, height: 12, right: 600, bottom: 12, x: 100, y: 0, toJSON: () => ({}),
    })
    const onScroll = vi.fn()
    render(<Scrollbar axis="x" offset={offset} scale={5} total={1000} onScroll={onScroll} />)
    return { bar: screen.getByRole('scrollbar'), onScroll }
  }

  it('drags the thumb from the beginning to the end of the grid', () => {
    // Offset -20 puts cell 0 at the track's left edge.
    const { bar, onScroll } = setup(-20)
    fireEvent.pointerDown(bar, { clientX: 110, pointerId: 1 })
    fireEvent.pointerMove(bar, { clientX: 110 + 450, pointerId: 1 })
    // The last 100 cells fill the track: cell 900 at its left edge.
    expect(onScroll).toHaveBeenLastCalledWith(900 - 20)
  })

  it('centers the view on a clicked spot of the track', () => {
    const { bar, onScroll } = setup(-20)
    fireEvent.pointerDown(bar, { clientX: 100 + 250, pointerId: 1 })
    expect(onScroll).toHaveBeenLastCalledWith(450 - 20)
  })

  it('jumps with Home and End', () => {
    const { bar, onScroll } = setup(300)
    fireEvent.keyDown(bar, { key: 'End' })
    expect(onScroll).toHaveBeenLastCalledWith(900 - 20)
    fireEvent.keyDown(bar, { key: 'Home' })
    expect(onScroll).toHaveBeenLastCalledWith(-20)
  })
})
