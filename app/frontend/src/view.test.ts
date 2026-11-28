import { beforeEach, describe, expect, it } from 'vitest'
import { loadView, saveView, VIEW_KEY } from './view'

describe('view storage', () => {
  beforeEach(() => localStorage.clear())

  it('returns null when nothing is stored', () => {
    expect(loadView(1, 64)).toBeNull()
  })

  it('round-trips a saved view', () => {
    saveView({ x: -12.5, y: 40, scale: 16 })
    expect(loadView(1, 64)).toEqual({ x: -12.5, y: 40, scale: 16 })
  })

  it('clamps the scale to the allowed range', () => {
    saveView({ x: 0, y: 0, scale: 500 })
    expect(loadView(1, 64)?.scale).toBe(64)
  })

  it('ignores malformed data', () => {
    localStorage.setItem(VIEW_KEY, 'not json')
    expect(loadView(1, 64)).toBeNull()
    localStorage.setItem(VIEW_KEY, JSON.stringify({ x: 1, y: 'a', scale: 8 }))
    expect(loadView(1, 64)).toBeNull()
  })
})
