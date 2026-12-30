/**
 * The expedition, as the browser sees it: the home port a person set out from,
 * and the contracts the game hands them.
 *
 * The server works out every number here from the openings (ADR 0028); this
 * file only reads it, and decides what the panel shows.
 */

import { refusalOf } from '@/refusal'
import type { Echo, PersonalSky } from '@/sky/fog'

/** A star the expedition names: always by MusicBrainz id, placed when the sky holds it. */
export interface PortStar {
  mbid: string
  id: number | null
  name: string | null
  x: number | null
  y: number | null
}

/** The home port, with the channels the player lands on: none, when no channel of it embeds. */
export interface Home extends PortStar {
  channels: string[]
}

/** A station a contract is about: a label by its Discogs id, or a scene by its Wikidata place. */
export interface ContractStation {
  kind: 'label' | 'scene'
  id: number
  name: string | null
}

export interface Contract {
  id: number
  /**
   * `home_sector`: the expedition's first, about the home port's
   * neighbourhood. `sector`: a contract of the day about a star's
   * neighbourhood. `station`: one about a station's roster.
   */
  kind: 'home_sector' | 'sector' | 'station'
  /** The star whose neighbourhood it is about; for a station, the star whose station it is. */
  star: PortStar
  station: ContractStation | null
  goal: number
  progress: number
  /** The research it pays once fulfilled. */
  reward: number
  /** `YYYY-MM-DD` in UTC for a contract of the day, `null` for the expedition's first. */
  day: string | null
  /** RFC 3339: when a contract of the day stops counting, the next midnight UTC. */
  due_at: string | null
  /** RFC 3339. */
  issued_at: string
  /** RFC 3339; `null` while it is still to do. */
  done_at: string | null
}

export interface Expedition {
  /** `null` until it has begun. */
  home: Home | null
  /** The day the board of contracts is on: `YYYY-MM-DD` in UTC. */
  today: string
  contracts: Contract[]
}

export const NO_EXPEDITION: Expedition = { home: null, today: '', contracts: [] }

export async function fetchExpedition(signal?: AbortSignal): Promise<Expedition> {
  const response = await fetch('/api/me/expedition', { signal, credentials: 'same-origin' })
  if (!response.ok) throw await refusalOf(response)
  return (await response.json()) as Expedition
}

/**
 * Sets out from the artist with this MusicBrainz id. Rejects with the refusal
 * the server gives: a star off the sky, an expedition already begun.
 */
export async function beginExpedition(mbid: string): Promise<Expedition> {
  const response = await fetch('/api/me/expedition', {
    method: 'PUT',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ mbid }),
  })
  if (!response.ok) throw await refusalOf(response)
  return (await response.json()) as Expedition
}

/**
 * The contracts the board shows: the expedition's first and today's, each
 * while it is still to do -- and once fulfilled while this page was open, until
 * it is put away. The moment a contract is fulfilled deserves to be seen; a
 * contract fulfilled last week, or yesterday's that ran out, does not need to
 * be seen again on every visit.
 */
export function contractsToShow(expedition: Expedition, fulfilledHere: ReadonlySet<number>, putAway: ReadonlySet<number>): Contract[] {
  return expedition.contracts.filter(contract => {
    if (contract.day !== null && contract.day !== expedition.today) return false
    if (contract.done_at === null) return true
    return fulfilledHere.has(contract.id) && !putAway.has(contract.id)
  })
}

/**
 * When a contract of the day runs out, in the reader's own time: its day ends
 * at midnight UTC, which is some other hour of the clock for most readers.
 */
export function until(dueAt: string, locale: string, timeZone?: string): string {
  return new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', timeZone }).format(new Date(dueAt))
}

/**
 * The contracts that were open in one answer and are fulfilled in the next:
 * the ones fulfilled while this page was open.
 */
export function newlyFulfilled(before: Expedition, after: Expedition): number[] {
  const wasOpen = new Set(before.contracts.filter(contract => contract.done_at === null).map(contract => contract.id))
  return after.contracts.filter(contract => contract.done_at !== null && wasOpen.has(contract.id)).map(contract => contract.id)
}

/**
 * The echoes of one star in this person's sky: the next steps a contract about
 * that star's neighbourhood is fulfilled by, in the order the server sends them.
 */
export function echoesOf(sky: PersonalSky, starId: number | null): Echo[] {
  if (starId === null) return []
  return sky.echoes.filter(echo => echo.of.includes(starId))
}

/** Whether the question "which artist do you love?" is still to be asked of this profile. */
export function asksForHome(me: { mode: string | null; home_port: string | null } | null): boolean {
  return me !== null && me.mode === 'explore' && me.home_port === null
}
