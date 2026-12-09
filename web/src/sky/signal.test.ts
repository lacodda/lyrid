import { describe, expect, it } from 'vitest'

import { BEARINGS, FULL, REACH, gainOf, signalFrom } from './signal'

const origin = { x: 0, y: 0 }

describe('a signal from the dark', () => {
  it('comes from the way its star is, north being up', () => {
    const from = (x: number, y: number) => signalFrom(origin, { x, y }).bearing
    expect([from(500, 0), from(500, 500), from(0, 500), from(-500, 500)]).toEqual(['e', 'ne', 'n', 'nw'])
    expect([from(-500, 0), from(-500, -500), from(0, -500), from(500, -500)]).toEqual(['w', 'sw', 's', 'se'])
    // Just either side of due west, where the angle turns from one sign to
    // the other.
    expect([from(-500, 1), from(-500, -1)]).toEqual(['w', 'w'])
  })

  it('gains a bar the closer it is, and has one from anywhere', () => {
    const bars = [5000, 700, 350, 170, 70].map(x => signalFrom(origin, { x, y: 0 }).bars)
    expect(bars).toEqual([1, 2, 3, 4, FULL])
  })

  it('is reached within reach, and not a step before', () => {
    expect(signalFrom(origin, { x: REACH, y: 0 }).reached).toBe(true)
    expect(signalFrom(origin, { x: REACH + 1, y: 0 }).reached).toBe(false)
  })

  it('plays louder with every bar, and never at full until it is reached', () => {
    const gains = Array.from({ length: FULL }, (_, index) => gainOf(index + 1))
    expect(gains).toEqual([...gains].sort((a, b) => a - b))
    expect(new Set(gains).size).toBe(FULL)
    expect(Math.min(...gains)).toBeGreaterThan(0)
    expect(Math.max(...gains)).toBeLessThan(1)
  })

  it('can be walked to by its bars and bearing alone, from anywhere on the sky', () => {
    // The walk a listener can make: step the way the arrow points, shorter
    // the stronger the signal. It has to end, and in steps one would take.
    const stride = [600, 300, 150, 60, 24]
    for (let angle = 0; angle < 360; angle += 7) {
      const star = { x: 1800 * Math.cos((angle * Math.PI) / 180), y: 1800 * Math.sin((angle * Math.PI) / 180) }
      let here = origin
      let steps = 0
      for (; steps < 40; steps++) {
        const heard = signalFrom(here, star)
        if (heard.reached) break
        const way = (BEARINGS.indexOf(heard.bearing) * Math.PI) / 4
        const step = stride[heard.bars - 1] ?? 0
        here = { x: here.x + step * Math.cos(way), y: here.y + step * Math.sin(way) }
      }
      expect(steps, `from ${String(angle)} degrees`).toBeLessThan(25)
    }
  })
})
