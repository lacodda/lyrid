/**
 * The far instruments, as the browser sees them: the telescope and the looks
 * taken through it, the probes and the stars they have read, and the radio
 * from the dark.
 *
 * The server decides what each shows and what it costs (ADR 0036). This file
 * only reads it, and says why an instrument cannot be used right now -- before
 * it is pressed, so a refusal is the exception and not the way to find out.
 */

import type { Station } from '@/api'
import type { Label } from '@/sky/labels'
import { refusalOf } from '@/refusal'

/** A place on the sky, in layout units. */
export interface Point {
  x: number
  y: number
}

/** A thread between two stars of a field: `[x, y, x, y]`. */
export type Thread = [number, number, number, number]

/** One look through the telescope: the shape of a field, and no star's name. */
export interface Look extends Point {
  threads: Thread[]
  /** RFC 3339. */
  looked_at: string
}

export interface Telescope {
  /** What a look costs, in light. */
  price: number
  /** How far around its middle a look reaches, in layout units. */
  field: number
  looks: Look[]
}

export interface Probe {
  id: number
  /** Where it was sent; `null` when the sky on show does not hold that star. */
  x: number | null
  y: number | null
  launched_at: string
  /** How many stars it set out to read, and how many it has. */
  reads: number
  read: number
  /** When it reads the next, or `null` once it is back. */
  next_at: string | null
  back_at: string
}

/** A star a probe has read. */
export interface Reading extends Point {
  id: number
  mbid: string
  name: string
  /** The probe that read it. */
  probe: number
  read_at: string
}

export interface Probes {
  /** How many probes can be out at once; none before the bay is bought. */
  bays: number
  /** The newest few, newest first. */
  probes: Probe[]
  /** Every star read so far, by any probe. */
  readings: Reading[]
}

async function read<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(path, { signal, credentials: 'same-origin' })
  if (!response.ok) throw await refusalOf(response)
  return (await response.json()) as T
}

async function point<T>(path: string, at: Point): Promise<T> {
  const response = await fetch(path, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ x: at.x, y: at.y }),
  })
  if (!response.ok) throw await refusalOf(response)
  return (await response.json()) as T
}

export function fetchTelescope(signal?: AbortSignal): Promise<Telescope> {
  return read('/api/me/telescope', signal)
}

/** Looks at the field around a place, and pays for it. */
export function takeLook(at: Point): Promise<Look> {
  return point('/api/me/telescope/looks', at)
}

export function fetchProbes(signal?: AbortSignal): Promise<Probes> {
  return read('/api/me/probes', signal)
}

/** Sends a probe to the sector around a place, and answers with the bay after it. */
export function sendProbe(at: Point): Promise<Probes> {
  return point('/api/me/probes', at)
}

/**
 * Tunes the antenna to the dark: the star to play first, and those behind it
 * for when its channel will not play. Empty when nothing unheard can play.
 */
export async function fetchDarkSignal(signal?: AbortSignal): Promise<Station[]> {
  return (await read<{ stars: Station[] }>('/api/me/signal', signal)).stars
}

/** Why a look cannot be taken where the telescope points, or `null` when it can. */
export type LookHold = 'seen' | 'short'

/**
 * The server's two rules, in its order: a field already seen is refused before
 * it is paid for. The server measures from the star nearest to the aim and this
 * from the aim itself, so at the very edge the two can differ, and then the
 * server's word is the one shown.
 */
export function lookHold(telescope: Telescope, at: Point, light: number | null): LookHold | null {
  if (telescope.looks.some(look => Math.hypot(look.x - at.x, look.y - at.y) < telescope.field / 2)) return 'seen'
  if (light !== null && light < telescope.price) return 'short'
  return null
}

/** The probes still out, the one back soonest first. */
export function probesOut(probes: Probes): Probe[] {
  return probes.probes.filter(probe => probe.next_at !== null).sort((a, b) => Date.parse(a.back_at) - Date.parse(b.back_at))
}

/** Why a probe cannot be sent, or `null` when one can. */
export type ProbeHold = 'no_bay' | 'out'

export function probeHold(probes: Probes): ProbeHold | null {
  if (probes.bays === 0) return 'no_bay'
  return probesOut(probes).length >= probes.bays ? 'out' : null
}

/** When something next changes on its own: the soonest reading of any probe out. */
export function nextReading(probes: Probes | null): number | null {
  const times = (probes?.probes ?? []).flatMap(probe => (probe.next_at === null ? [] : [Date.parse(probe.next_at)]))
  return times.length === 0 ? null : Math.min(...times)
}

/** A stretch of time as whole hours and minutes, never less than a minute. */
export function hoursAndMinutes(ms: number): { hours: number; minutes: number } {
  const total = Math.max(1, Math.ceil(ms / 60_000))
  return { hours: Math.floor(total / 60), minutes: total % 60 }
}

/** The names written in a field, the largest first: what a look says in words. */
export function namesIn(labels: readonly Label[], at: Point, field: number, most = 3): string[] {
  const inside = labels.filter(label => Math.hypot(label.x - at.x, label.y - at.y) <= field).sort((a, b) => b.members - a.members)
  // A genre and a style can share a name, and saying it twice says less.
  return [...new Set(inside.map(label => label.name))].slice(0, most)
}
