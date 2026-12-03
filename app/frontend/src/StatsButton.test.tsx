import { describe, expect, it } from 'vitest'
import { beatLevel, beatPeriod } from './StatsButton'

describe('heartbeat', () => {
  it('beats faster as the reset gets closer, within 0.25 to 1.5 s a beat', () => {
    const periods = [60000, 20000, 10000, 3000, 500, 0].map(beatPeriod)
    expect(periods).toEqual([...periods].sort((a, b) => b - a))
    expect(periods[0]).toBe(1.5)
    expect(periods.at(-1)).toBe(0.25)
    expect(beatPeriod(10000)).toBeCloseTo(0.65)
  })

  it('swells to full strength a quarter into a beat, then rests', () => {
    expect(beatLevel(0)).toBe(0)
    expect(beatLevel(0.25)).toBeCloseTo(1)
    expect(beatLevel(0.75)).toBe(0)
    expect(beatLevel(3.25)).toBeCloseTo(1)
  })
})
