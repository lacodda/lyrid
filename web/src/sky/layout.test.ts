import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

import { QUERIES, SHEET_FLOOR, SHEET_SHARE, aimInto, clearMiddle, freeRoom, pointedAt, sheetHeight, sheetPlace, type Room } from './layout'
import { pinch, type Point } from './touch'

describe('the boundaries of the arrangements', () => {
  const css = readFileSync(fileURLToPath(new URL('../styles.css', import.meta.url)), 'utf8')

  /** The media query a variant in the stylesheet is written with. */
  const variant = (name: string) => {
    const at = css.indexOf(`@custom-variant ${name} {`)
    return at < 0 ? undefined : /@media ([^{]+?)\s*\{/.exec(css.slice(at))?.[1]
  }

  it('are the same in the classes and in the code', () => {
    // A window where the classes moved the pieces for a phone and the code
    // rendered them for a laptop would get half of each arrangement.
    expect(variant('narrow')).toBe(QUERIES.narrow)
    expect(variant('short')).toBe(QUERIES.short)
  })

  it('cover every window once', () => {
    // Each query by hand, at the corners of the boundaries: 40 and 48 rem
    // wide, 30 rem tall, in pixels at 16 to the rem.
    const narrow = (w: number, h: number) => w < 640 || (w < 768 && h >= 480)
    const short = (w: number, h: number) => w >= 640 && h < 480
    const compact = (w: number, h: number) => w < 768 || h < 480
    const wide = (w: number, h: number) => w >= 768 && h >= 480
    for (const w of [320, 639, 640, 700, 767, 768, 844, 1440]) {
      for (const h of [300, 390, 479, 480, 844, 900]) {
        const matched = [narrow(w, h), short(w, h), wide(w, h)].filter(Boolean)
        expect(matched, `${String(w)}x${String(h)}`).toHaveLength(1)
        expect(compact(w, h)).toBe(narrow(w, h) || short(w, h))
      }
    }
    // And the stylesheet says the same of `compact` and `wide`.
    expect(variant('compact')).toBe('(width < 48rem), (height < 30rem)')
    expect(variant('wide')).toBe('(width >= 48rem) and (height >= 30rem)')
  })

  it('put a phone on its side in the short one', () => {
    const short = (w: number, h: number) => w >= 640 && h < 480
    // 844x390 and 932x430 on their sides, and the smallest phone in use.
    expect(short(844, 390)).toBe(true)
    expect(short(932, 430)).toBe(true)
    expect(short(667, 375)).toBe(true)
    // A laptop's window is not short, nor is a phone held upright.
    expect(short(1280, 633)).toBe(false)
    expect(short(390, 844)).toBe(false)
  })
})

describe('a sheet on a phone held upright', () => {
  it('takes its share of the window when little sits above it', () => {
    expect(sheetHeight(844, 110)).toBe(Math.round(844 * SHEET_SHARE))
  })

  it('stops short of what is pinned to the top', () => {
    // The player under the search box ends at 370: the sheet may not reach it.
    const height = sheetHeight(844, 370)
    expect(height).toBeLessThan(844 * SHEET_SHARE)
    expect(844 - height).toBeGreaterThan(370)
  })

  it('keeps a height that can be read on a window too short for both', () => {
    expect(sheetHeight(480, 370)).toBe(SHEET_FLOOR)
  })

  it('is never taller than the window', () => {
    expect(sheetHeight(180, 0)).toBeLessThanOrEqual(180)
  })
})

describe('aiming a star into the free sky', () => {
  // A window 400 by 800 CSS pixels showing 400 by 800 layout units at scale 1.
  const now = { visible: { minX: -200, minY: -400, maxX: 200, maxY: 400 }, view: { x: 0, y: 0, scale: 1 } }
  const upright: Room = { width: 400, height: 800, column: { top: 60, right: 384, bottom: 100 } }

  /** Where a star lands on screen, in CSS pixels from the top left. */
  const landsAt = (star: { x: number; y: number }, camera: { x: number; y: number; scale: number }, size: { width: number; height: number }) => ({
    x: size.width / 2 + (star.x - camera.x) * camera.scale,
    y: size.height / 2 - (star.y - camera.y) * camera.scale,
  })

  it('lands the star above the sheet on a phone held upright', () => {
    const view = aimInto({ x: 10, y: 50 }, 1, now, upright, freeRoom('narrow', upright))
    const sheetTop = 800 - sheetHeight(800, 100)
    expect(view.x).toBe(10)
    expect(landsAt({ x: 10, y: 50 }, view, upright).y).toBeCloseTo((100 + sheetTop) / 2)
  })

  it('lands it there at another scale too', () => {
    // A flight zooms in: a pixel is an eighth of what it is now.
    const view = aimInto({ x: 0, y: 50 }, 8, now, upright, freeRoom('narrow', upright))
    const sheetTop = 800 - sheetHeight(800, 100)
    expect(view.scale).toBe(8)
    expect(landsAt({ x: 0, y: 50 }, view, upright).y).toBeCloseTo((100 + sheetTop) / 2)
  })

  it('leaves the star in the middle when there is no strip to aim for', () => {
    // The top pieces and the sheet meet: nowhere is better than the middle.
    const full: Room = { ...upright, column: { ...upright.column, bottom: 480 } }
    expect(aimInto({ x: 3, y: 4 }, 2, now, full, freeRoom('narrow', full))).toEqual({ x: 3, y: 4, scale: 2 })
  })

  // A phone on its side: 844 by 390, the column down the left 352 wide from
  // under the search box, showing 844 by 390 layout units at scale 1.
  const side: Room = { width: 844, height: 390, column: { top: 60, right: 368, bottom: 374 } }
  const wide = { visible: { minX: -422, minY: -195, maxX: 422, maxY: 195 }, view: { x: 0, y: 0, scale: 1 } }

  it('lands the star between the column and the sheet on a phone on its side', () => {
    const free = freeRoom('short', side)
    // The sheet mirrors the column: as wide as it, plus the gutter.
    expect(free).toEqual({ minX: 368, maxX: 476, minY: 60, maxY: 390 })
    const star = { x: 300, y: -120 }
    const at = landsAt(star, aimInto(star, 1, wide, side, free), side)
    expect(at.x).toBeCloseTo(422)
    expect(at.y).toBeCloseTo((60 + 390) / 2)
  })

  it('lands the star in the middle of any free part, off the middle across too', () => {
    // Free only on the left half: the star goes to the middle of that half.
    const star = { x: 100, y: 40 }
    const free = { minX: 0, maxX: 400, minY: 0, maxY: 390 }
    const at = landsAt(star, aimInto(star, 1, wide, side, free), side)
    expect(at.x).toBeCloseTo(200)
    expect(at.y).toBeCloseTo(195)
  })

  it('aims each axis on its own', () => {
    // A window so narrow that column and sheet meet: the star keeps the
    // middle across, and is still aimed under the search box.
    const tight: Room = { width: 667, height: 375, column: { top: 60, right: 330, bottom: 359 } }
    const view = aimInto({ x: 0, y: 0 }, 1, wide, tight, freeRoom('short', tight))
    expect(view.x).toBe(0)
    expect(view.y).not.toBe(0)
  })
})

describe('where the instruments point', () => {
  const now = { view: { x: 100, y: 50, scale: 2 }, visible: { minX: -95, minY: -161, maxX: 295, maxY: 261 } }

  it('is the middle of a wide window, whatever has been measured', () => {
    const room: Room = { width: 1440, height: 900, column: { top: 80, right: 1400, bottom: 880 } }
    expect(pointedAt('wide', room, now)).toEqual({ x: 100, y: 50 })
  })

  it('is the middle of the sky under the column on a phone held upright', () => {
    const room: Room = { width: 390, height: 844, column: { top: 60, right: 374, bottom: 300 } }
    expect(clearMiddle('narrow', room)).toEqual({ dx: 0, dy: 150 })
    // 422 units over 844 pixels: half a unit a pixel, and down the screen is
    // down the sky.
    expect(pointedAt('narrow', room, now)).toEqual({ x: 100, y: 50 - 75 })
  })

  it('is the middle of the sky beside the column on a phone on its side', () => {
    const room: Room = { width: 844, height: 390, column: { top: 60, right: 368, bottom: 374 } }
    expect(clearMiddle('short', room)).toEqual({ dx: 184, dy: 0 })
    expect(pointedAt('short', room, { ...now, visible: { ...now.visible, minY: -47.5, maxY: 147.5 } })).toEqual({ x: 100 + 92, y: 50 })
  })

  it('is the middle of what the column and the telescope leave between them', () => {
    const room: Room = { width: 844, height: 390, column: { top: 60, right: 368, bottom: 374 }, aside: 288 }
    // Clear from 368 to 556: its middle is 462, forty right of the window's.
    expect(clearMiddle('short', room)).toEqual({ dx: 40, dy: 0 })
  })

  it('is the middle of the view until anything has been measured', () => {
    const room: Room = { width: 0, height: 0, column: { top: 0, right: 0, bottom: 0 } }
    expect(pointedAt('narrow', room, now)).toEqual({ x: 100, y: 50 })
  })
})

describe('where a sheet sits', () => {
  it('rises from the bottom on a phone held upright, short of the column', () => {
    const room: Room = { width: 390, height: 844, column: { top: 60, right: 374, bottom: 370 } }
    expect(sheetPlace('narrow', room)).toEqual({ side: 'bottom', maxHeight: sheetHeight(844, 370) })
  })

  it('comes in from the right on a phone on its side, from the top of the column', () => {
    const room: Room = { width: 844, height: 390, column: { top: 60, right: 368, bottom: 374 } }
    expect(sheetPlace('short', room)).toEqual({ side: 'right', top: 60 })
  })
})

describe('a pinch', () => {
  const camera = { x: 100, y: 50, scale: 2 }
  const pair = (a: Point, b: Point) => [a, b] as const
  const under = (cam: typeof camera, at: Point) => ({ x: cam.x + at.x / cam.scale, y: cam.y + at.y / cam.scale })

  it('zooms by how far the fingers spread', () => {
    const next = pinch(camera, pair({ x: -50, y: 0 }, { x: 50, y: 0 }), pair({ x: -100, y: 0 }, { x: 100, y: 0 }), 0.1, 400)
    expect(next.scale).toBe(4)
  })

  it('keeps the sky under the middle of the fingers under it', () => {
    const from = pair({ x: 20, y: 40 }, { x: 120, y: 40 })
    const to = pair({ x: -10, y: 90 }, { x: 190, y: 110 })
    const next = pinch(camera, from, to, 0.1, 400)
    const held = under(camera, { x: 70, y: 40 })
    const still = under(next, { x: 90, y: 100 })
    expect(still.x).toBeCloseTo(held.x)
    expect(still.y).toBeCloseTo(held.y)
  })

  it('pans when both fingers move together', () => {
    const next = pinch(camera, pair({ x: 0, y: 0 }, { x: 100, y: 0 }), pair({ x: 30, y: 0 }, { x: 130, y: 0 }), 0.1, 400)
    expect(next.scale).toBe(2)
    expect(next.x).toBe(85)
  })

  it('stops at the bounds the wheel stops at', () => {
    const out = pinch(camera, pair({ x: -100, y: 0 }, { x: 100, y: 0 }), pair({ x: -1, y: 0 }, { x: 1, y: 0 }), 0.5, 400)
    expect(out.scale).toBe(0.5)
    const far = pinch(camera, pair({ x: -1, y: 0 }, { x: 1, y: 0 }), pair({ x: -900, y: 0 }, { x: 900, y: 0 }), 0.5, 400)
    expect(far.scale).toBe(400)
  })

  it('ignores two fingers with no distance between them', () => {
    expect(pinch(camera, pair({ x: 5, y: 5 }, { x: 5, y: 5 }), pair({ x: 0, y: 0 }, { x: 9, y: 9 }), 0.1, 400)).toBe(camera)
  })
})
