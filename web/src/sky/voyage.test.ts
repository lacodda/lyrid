import { describe, expect, it } from 'vitest'

import { GLIDE_MS, glideAt, type Glide } from './voyage'

const glide: Glide = { from: { x: 0, y: 0 }, to: { x: 100, y: -50 }, start: 1000 }

describe('a hop on the sky', () => {
  it('starts where the ship stood and ends where it went, and says when it has', () => {
    expect(glideAt(glide, 1000, false)).toEqual({ x: 0, y: 0, arrived: false })
    expect(glideAt(glide, 1000 + GLIDE_MS, false)).toEqual({ x: 100, y: -50, arrived: true })
  })

  it('never goes past either end, before it starts or long after it ends', () => {
    expect(glideAt(glide, 0, false)).toMatchObject({ x: 0, y: 0 })
    expect(glideAt(glide, 1000 + GLIDE_MS * 10, false)).toEqual({ x: 100, y: -50, arrived: true })
  })

  it('eases: slower at the ends than through the middle', () => {
    const early = glideAt(glide, 1000 + GLIDE_MS * 0.1, false).x
    const middle = glideAt(glide, 1000 + GLIDE_MS * 0.5, false).x - glideAt(glide, 1000 + GLIDE_MS * 0.4, false).x
    expect(early).toBeLessThan(middle)
    expect(glideAt(glide, 1000 + GLIDE_MS / 2, false).x).toBeCloseTo(50)
  })

  it('is simply there for someone who asked for less motion', () => {
    expect(glideAt(glide, 1000, true)).toEqual({ x: 100, y: -50, arrived: true })
  })
})
