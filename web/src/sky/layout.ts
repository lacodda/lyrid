import { useSyncExternalStore } from 'react'

import type { Bounds, View } from './Sky'

/**
 * The three arrangements of the sky's chrome, and the arithmetic they share.
 *
 * On a wide window the chrome is two columns floating over the sky. A phone
 * held upright has room for neither, so the card and the tools become sheets
 * that rise from the bottom edge and the player sits under the search box
 * where a sheet cannot cover it (ADR 0031). A phone on its side has the width
 * of a small laptop and the height of nothing: two columns there are slivers,
 * so the player stands on the left under the mark and the sheets come in from
 * the right under the search box, the same two halves side by side instead of
 * one above the other (ADR 0033). This module holds the boundaries and the
 * arithmetic of both; the components only ask it.
 */

/** Which arrangement the window gets. */
export type Layout = 'wide' | 'narrow' | 'short'

/**
 * The media queries of the two arrangements that are not the wide one.
 *
 * The same strings are the `narrow` and `short` variants in `styles.css`, and
 * a test holds the two to each other: the classes that move the pieces and the
 * code that decides which pieces there are must change at the same pixel, or a
 * window in between gets half of each.
 *
 * Short is a window under 30 rem tall and at least 40 rem wide: every phone on
 * its side (the tallest are about 430 px), and nothing a laptop shows. Narrow
 * is what is left below the old 48 rem boundary, plus anything under 40 rem
 * however short -- there a column beside the player would have no width.
 */
export const QUERIES = {
  narrow: '(width < 40rem), (width < 48rem) and (height >= 30rem)',
  short: '(width >= 40rem) and (height < 30rem)',
} as const satisfies Record<Exclude<Layout, 'wide'>, string>

function subscribe(changed: () => void): () => void {
  const queries = Object.values(QUERIES).map(query => window.matchMedia(query))
  for (const query of queries) query.addEventListener('change', changed)
  return () => {
    for (const query of queries) query.removeEventListener('change', changed)
  }
}

function current(): Layout {
  if (window.matchMedia(QUERIES.short).matches) return 'short'
  if (window.matchMedia(QUERIES.narrow).matches) return 'narrow'
  return 'wide'
}

/** The arrangement the window has now; follows a resize or a turn. */
export function useLayout(): Layout {
  return useSyncExternalStore(subscribe, current, () => 'wide')
}

/** The share of the window's height a sheet may take when nothing is above it. */
export const SHEET_SHARE = 0.6

/** The least a sheet is given, in CSS pixels, however much sits above it. */
export const SHEET_FLOOR = 224

/** The gap kept between a sheet and what sits above it, in CSS pixels. */
const GAP = 8

/**
 * How tall a bottom sheet may be, in CSS pixels.
 *
 * `ceiling` is where the pieces pinned to the top of the window end -- the
 * search box, and under it the player. A sheet stops short of them rather than
 * rising over them: the player is a video, and YouTube's player has to stay in
 * view while it plays. The floor wins only on a window too short for both,
 * where a sheet nobody can read would be worse than one that overlaps.
 */
export function sheetHeight(height: number, ceiling: number): number {
  const room = height - ceiling - GAP
  return Math.round(Math.max(Math.min(SHEET_FLOOR, height), Math.min(height * SHEET_SHARE, room)))
}

/**
 * The window and the column of pieces under the search box, as measured.
 *
 * In CSS pixels from the window's top left. The column is the player with
 * what is marked and the route: across the top on a narrow screen, down the
 * left on a short one.
 */
export interface Room {
  width: number
  height: number
  column: { top: number; right: number; bottom: number }
  /** What a panel against the right edge takes of a short window, when one stands there. */
  aside?: number
}

/**
 * The raised telescope's panel on a short window: 256 pixels, its margin from
 * the edge and the gap beside it. On the right, across the sky from the column,
 * because a player in the column leaves nothing under it there.
 */
export const FAR_ASIDE = 256 + 2 * 16

/**
 * Where a sheet sits in an arrangement that has them.
 *
 * Narrow: from the bottom edge, as tall as `sheetHeight` allows. Short: from
 * the right edge, from the top of the column down -- under the search box, the
 * height the column on the left has.
 */
export type SheetPlace = { side: 'bottom'; maxHeight: number } | { side: 'right'; top: number }

export function sheetPlace(layout: Exclude<Layout, 'wide'>, room: Room): SheetPlace {
  return layout === 'narrow'
    ? { side: 'bottom', maxHeight: sheetHeight(room.height, room.column.bottom) }
    : { side: 'right', top: room.column.top }
}

/**
 * The part of the window a sheet and the column leave to the sky.
 *
 * Narrow: the strip between the column and the top of the sheet, the whole
 * width. Short: right of the column and left of the sheet, under the search
 * box. The sheet there is as wide as the column plus the gutter, by the one
 * `--side` width both are given, so its edge is where the column's right edge
 * is mirrored: worked out from the column rather than measured, because when a
 * star is picked its sheet has not opened yet.
 */
export function freeRoom(layout: Exclude<Layout, 'wide'>, room: Room): Bounds {
  if (layout === 'narrow') {
    return { minX: 0, maxX: room.width, minY: room.column.bottom, maxY: room.height - sheetHeight(room.height, room.column.bottom) }
  }
  return { minX: room.column.right, maxX: room.width - room.column.right, minY: room.column.top, maxY: room.height }
}

/** The least strip of sky worth aiming a star into, in CSS pixels. */
const WORTH_AIMING = 48

/**
 * The camera that shows a star in the part of the window left free.
 *
 * A flight ends with its star in the middle of the window, and on a phone the
 * middle of the window is under the card that the same press opened. So the
 * camera is moved by as much as the middle of the free part is off the
 * window's: the star lands between the column and the sheet. Each axis on its
 * own: where the free part is narrower than a strip worth aiming into -- the
 * player and the card filling the screen between them -- the star stays in
 * the middle on that axis, since nowhere is better.
 *
 * `free` is in CSS pixels from the window's top left. `visible` and `view` are
 * the sky as it is now; they give the size of a CSS pixel in layout units,
 * which the target's own scale then corrects.
 */
export function aimInto(
  star: { x: number; y: number },
  scale: number,
  now: { visible: Bounds; view: View },
  size: { width: number; height: number },
  free: Bounds
): View {
  if (size.height <= 0) return { x: star.x, y: star.y, scale }
  const perPixel = ((now.visible.maxY - now.visible.minY) / size.height) * (now.view.scale / scale)
  const across = free.maxX - free.minX >= WORTH_AIMING ? size.width / 2 - (free.minX + free.maxX) / 2 : 0
  const down = free.maxY - free.minY >= WORTH_AIMING ? size.height / 2 - (free.minY + free.maxY) / 2 : 0
  // Layout `y` grows upward and screen `y` downward: a star above the middle
  // of the window is one the camera sits below. `x` grows the same way in both.
  return { x: star.x + across * perPixel, y: star.y - down * perPixel, scale }
}

/**
 * The middle of the sky left clear, in CSS pixels from the middle of the
 * window: where the instruments that point at a place point.
 *
 * On a wide window that is the middle of the window, the place the compass
 * names. On a phone the column of pieces stands over a good part of the sky, and
 * the middle of the window may be under it.
 */
export function clearMiddle(layout: Layout, room: Room): { dx: number; dy: number } {
  if (layout === 'narrow') return { dx: 0, dy: room.column.bottom / 2 }
  if (layout === 'short') return { dx: (room.column.right - (room.aside ?? 0)) / 2, dy: 0 }
  return { dx: 0, dy: 0 }
}

/** The place on the sky under that middle. */
export function pointedAt(layout: Layout, room: Room, now: { visible: Bounds; view: View }): { x: number; y: number } {
  const { dx, dy } = clearMiddle(layout, room)
  if (room.height <= 0) return { x: now.view.x, y: now.view.y }
  const perPixel = (now.visible.maxY - now.visible.minY) / room.height
  // Screen `y` grows downward and the sky's upward.
  return { x: now.view.x + dx * perPixel, y: now.view.y - dy * perPixel }
}
