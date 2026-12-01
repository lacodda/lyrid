/**
 * The ship on the sky between two stars: where its marker is drawn while it
 * flies, one frame at a time.
 *
 * Arithmetic kept apart from the render loop for the reason `flight.ts` is:
 * an easing that overshoots or a glide that never ends is invisible in a
 * glance at the sky and plain in a test.
 */

/** How long a hop takes to fly, in milliseconds. */
export const GLIDE_MS = 1200

/** A point of the layout. */
export interface Point {
  x: number
  y: number
}

/** A hop under way: from one star to another, begun at a moment of the page's clock. */
export interface Glide {
  from: Point
  to: Point
  start: number
}

/**
 * Where the ship is drawn at `now`, and whether it has arrived.
 *
 * Eased at both ends, so it sets off and comes in rather than sliding at one
 * speed. With `instant` -- someone who asked for reduced motion -- it is simply
 * there.
 */
export function glideAt(glide: Glide, now: number, instant: boolean): Point & { arrived: boolean } {
  const progress = instant ? 1 : Math.min(Math.max((now - glide.start) / GLIDE_MS, 0), 1)
  const eased = progress * progress * (3 - 2 * progress)
  return {
    x: glide.from.x + (glide.to.x - glide.from.x) * eased,
    y: glide.from.y + (glide.to.y - glide.from.y) * eased,
    arrived: progress >= 1,
  }
}
