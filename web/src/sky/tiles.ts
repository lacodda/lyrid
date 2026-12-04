/**
 * Reading the tile pyramid.
 *
 * The format is specified in `reference/tile-format`: a 16-byte header, then
 * 20-byte records of (artist id, x, y, brightness, begin year), little-endian.
 * Nothing here parses — a tile becomes a typed-array view and goes to the GPU.
 */

import { SkyFailure } from './failure'
import type { Star } from './renderer'

const HEADER = 16
const RECORD = 20
const MAGIC = 'LYST'
/**
 * The one format this client reads.
 *
 * Checked, not assumed: format 1 had 16-byte records, and reading one of those
 * with a 20-byte stride would put every star after the first somewhere else —
 * a sky that draws and is wrong, which is worse than one that does not draw.
 */
const VERSION = 2

/** Floats per star in a packed buffer: x, y, brightness, year. */
export const STRIDE = 4

/** The world the tiles cover, from `sky.json`. */
export interface Sky {
  min_x: number
  min_y: number
  max_x: number
  max_y: number
  max_level: number
  record_bytes: number
  /**
   * Which cut of the sky this is. Put into every tile address so a browser's
   * day-long cache of the previous cut is never read as this one; absent in a
   * sky cut before stamps existed.
   */
  stamp?: number
}

/** A file of this cut, addressed so no other cut's cached copy can answer. */
export function stamped(sky: Sky, root: string, path: string): string {
  return sky.stamp === undefined ? `${root}/${path}` : `${root}/${path}?v=${String(sky.stamp)}`
}

/** One tile's stars, packed for the GPU and readable for the UI. */
export interface Tile {
  /** (x, y, brightness, year) quadruples, ready for `SkyRenderer.upload`. */
  packed: Float32Array
  /** The same stars with their ids, for hit testing and search. */
  stars: Star[]
}

/**
 * Reads the manifest: the sky's extent and how deep its pyramid goes.
 *
 * Every way it can fail is a `SkyFailure` with the code the reader is told
 * and the detail the console is: a 404 is a stand whose sky was never cut, a
 * 5xx or no answer at all is a stand out of reach, and anything else -- a
 * proxy's page, a manifest of another shape -- is a sky that cannot be read.
 * An abort is passed on as it came, since nobody is waiting for its message.
 */
export async function fetchSky(root = '/tiles', signal?: AbortSignal): Promise<Sky> {
  const address = `${root}/sky.json`
  let response: Response
  try {
    response = await fetch(address, { signal })
  } catch (cause) {
    if (signal?.aborted) throw cause
    throw new SkyFailure('unreachable', `GET ${address} failed: ${String(cause)}`)
  }
  if (response.status === 404) {
    throw new SkyFailure('not-built', `GET ${address} answered 404: the sky has not been built yet, run \`lyrid layout --tiles\``)
  }
  if (!response.ok) {
    throw new SkyFailure(response.status >= 500 ? 'unreachable' : 'unreadable', `GET ${address} answered ${String(response.status)}`)
  }
  let body: unknown
  try {
    body = await response.json()
  } catch (cause) {
    if (signal?.aborted) throw cause
    throw new SkyFailure('unreadable', `GET ${address} is not JSON: ${String(cause)}`)
  }
  if (!isSky(body)) throw new SkyFailure('unreadable', `GET ${address} is not a sky manifest`)
  return body
}

/**
 * Reads one tile, or `null` when there is none.
 *
 * **A tile is identified by its magic, never by the status code.** A dev
 * server answers a missing file with 200 and an HTML fallback page, and a
 * CDN or a single-page host may do the same; trusting the status turns that
 * page into a tile and throws on the first zoom. A hole in the pyramid -- a
 * tile with no stars, which is never written -- answers 204 on a stand, and its
 * empty body falls out on the length check below.
 */
export async function fetchTile(
  sky: Sky,
  level: number,
  col: number,
  row: number,
  root = '/tiles',
  signal?: AbortSignal
): Promise<Tile | null> {
  const response = await fetch(stamped(sky, root, `${String(level)}/${String(col)}/${String(row)}.bin`), { signal })
  if (!response.ok) return null
  const buffer = await response.arrayBuffer()
  if (buffer.byteLength < HEADER) return null

  const view = new DataView(buffer)
  if (String.fromCharCode(...new Uint8Array(buffer, 0, 4)) !== MAGIC) return null
  if (view.getUint16(4, true) !== VERSION) return null

  const count = view.getUint32(8, true)
  if (buffer.byteLength < HEADER + count * RECORD) return null

  const packed = new Float32Array(count * STRIDE)
  const stars: Star[] = new Array<Star>(count)
  for (let i = 0; i < count; i++) {
    const at = HEADER + i * RECORD
    const x = view.getFloat32(at + 4, true)
    const y = view.getFloat32(at + 8, true)
    const brightness = view.getFloat32(at + 12, true)
    const year = view.getInt16(at + 16, true)
    packed[i * STRIDE] = x
    packed[i * STRIDE + 1] = y
    packed[i * STRIDE + 2] = brightness
    packed[i * STRIDE + 3] = year
    stars[i] = { artistId: view.getInt32(at, true), x, y, brightness, year }
  }
  return { packed, stars }
}

/** Every tile of one level, concatenated. */
export async function fetchLevel(sky: Sky, level: number, root = '/tiles', signal?: AbortSignal): Promise<Tile> {
  const side = 2 ** level
  const requests: Promise<Tile | null>[] = []
  for (let col = 0; col < side; col++) {
    for (let row = 0; row < side; row++) {
      requests.push(fetchTile(sky, level, col, row, root, signal))
    }
  }
  const tiles = (await Promise.all(requests)).filter((tile): tile is Tile => tile !== null)

  const total = tiles.reduce((sum, tile) => sum + tile.packed.length, 0)
  const packed = new Float32Array(total)
  const stars: Star[] = []
  let at = 0
  for (const tile of tiles) {
    packed.set(tile.packed, at)
    at += tile.packed.length
    stars.push(...tile.stars)
  }
  return { packed, stars }
}

/**
 * Which pyramid level suits a zoom.
 *
 * Levels filter by brightness rather than resolution, so this is "how much of
 * the sky is on screen" turned into "how many stars to admit".
 */
/**
 * What the render loop should do about the level it wants to show.
 *
 * Pulled out of the loop because the rule has a trap in it, and a trap in a
 * render loop is invisible: the placeholder that marks a level as *being
 * fetched* must never reach the renderer. Uploading it would draw nothing and
 * record the level as shown, so the real tiles arriving a moment later would
 * find the level already "current" and never replace them — an empty sky, for
 * good.
 */
export type TileAction = { do: 'fetch' } | { do: 'upload' } | { do: 'wait' }

export function tileAction(tile: Tile | undefined, wanted: number, shown: number): TileAction {
  if (!tile) return { do: 'fetch' }
  // Still a placeholder: keep drawing whatever is already uploaded.
  if (tile.packed.length === 0) return { do: 'wait' }
  return wanted === shown ? { do: 'wait' } : { do: 'upload' }
}

/**
 * The levels worth fetching before they are asked for.
 *
 * Zooming is the one move whose next step is predictable: from level 3 you go
 * to 2 or to 4, never to 7. Fetching both while the person is still looking at
 * 3 turns the next zoom from a wait into nothing at all — and the level they
 * do not take is a few hundred kilobytes that the browser cache keeps for the
 * visit after this one.
 *
 * Only the immediate neighbours. Two steps out is four more levels for a move
 * that needs two deliberate gestures to reach, which is bandwidth spent on a
 * guess rather than on a likelihood.
 */
export function neighbouringLevels(sky: Sky, level: number): number[] {
  return [level - 1, level + 1].filter(candidate => candidate >= 0 && candidate <= sky.max_level)
}

export function levelFor(sky: Sky, visibleSpan: number): number {
  const span = sky.max_x - sky.min_x
  const fraction = Math.max(visibleSpan / span, 1e-6)
  const level = Math.round(Math.log2(1 / fraction))
  return Math.max(0, Math.min(level, sky.max_level))
}

function isSky(value: unknown): value is Sky {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as Record<string, unknown>
  return (
    typeof candidate.min_x === 'number' &&
    typeof candidate.min_y === 'number' &&
    typeof candidate.max_x === 'number' &&
    typeof candidate.max_y === 'number' &&
    typeof candidate.max_level === 'number'
  )
}
