/**
 * Walking to a signal from the dark: how strong it is from here, which way it
 * comes from, and when it has been reached.
 *
 * The antenna says where its star is in the two ways an antenna can -- louder
 * as you come closer, and roughly from where -- and never the place itself:
 * eight bearings and five bars, so finding it is a walk of a few steps rather
 * than one press (ADR 0036).
 */

/** How near the middle of the view has to come, in layout units: under twice the reach of a star's light. */
export const REACH = 24

/** Within each of these distances the signal gains a bar; the first is always there. */
const BARS = [720, 360, 180, 80] as const

/** The most bars a signal shows before it is reached. */
export const FULL = BARS.length + 1

/** How loud the player is at each number of bars, as a share of the listener's own volume. */
const GAIN = [0.1, 0.2, 0.35, 0.55, 0.75] as const

/** The eight ways a signal can come from, anticlockwise from the east. */
export const BEARINGS = ['e', 'ne', 'n', 'nw', 'w', 'sw', 's', 'se'] as const

export type Bearing = (typeof BEARINGS)[number]

/** The signal, as the antenna hears it from one place. */
export interface Signal {
  /** 1 to `FULL`. */
  bars: number
  /** Which way it comes from; meaningless once it is reached. */
  bearing: Bearing
  /** The place listened from is on top of it. */
  reached: boolean
}

interface Point {
  x: number
  y: number
}

export function signalFrom(here: Point, star: Point): Signal {
  const dx = star.x - here.x
  const dy = star.y - here.y
  const distance = Math.hypot(dx, dy)
  // The sky's y grows upward, so north is up and the angle needs no flip.
  const eighth = Math.round(Math.atan2(dy, dx) / (Math.PI / 4))
  return {
    bars: 1 + BARS.filter(within => distance <= within).length,
    bearing: BEARINGS[(eighth + BEARINGS.length) % BEARINGS.length] ?? 'e',
    reached: distance <= REACH,
  }
}

/** The share of the listener's volume a signal this strong is played at. */
export function gainOf(bars: number): number {
  return GAIN[Math.min(Math.max(bars, 1), FULL) - 1] ?? GAIN[0]
}
