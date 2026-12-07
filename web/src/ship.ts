/**
 * The ship, as the browser sees it: where it stands, the fuel it holds, the
 * routes from there, and flying it.
 *
 * The server works out every number here -- the fuel from the openings and the
 * log of flights, the routes from the similarity the sky was laid out from
 * (ADR 0032) -- and decides how a blind jump comes out. This file only reads
 * it, and says what the panel and the card make of it.
 */

import type { PortStar } from '@/expedition'
import { refusalOf } from '@/refusal'

/** A star the ship can hop to from where it stands. */
export interface Route {
  id: number
  mbid: string
  x: number
  y: number
}

/** How the ship moved. */
export type FlightKind = 'hop' | 'blind'

/** What a flight came to: `lost` is a blind jump that misfired, `bonus` one that burnt nothing. */
export type Outcome = 'arrived' | 'lost' | 'bonus'

export interface Flight {
  kind: FlightKind
  outcome: Outcome
  /** MusicBrainz ids. `to` is `null` exactly when the flight was lost. */
  from: string
  to: string | null
  /** The fuel it burnt. */
  cost: number
  /** RFC 3339. */
  at: string
}

export interface Ship {
  /** The star it stands at; placed when the sky on show holds it. */
  star: PortStar
  fuel: number
  tank: number
  costs: { hop: number; blind: number }
  /** How many routes the drive reaches from a star: eight, and four more for each stage of the engine. */
  reach: number
  /** Empty when the sky on show does not hold the star it stands at. */
  routes: Route[]
  /** The last flight, or `null` before the first. */
  last: Flight | null
}

/** A flight made, and the ship as it stands after it. */
export interface Flown {
  flight: Flight
  ship: Ship
}

export async function fetchShip(signal?: AbortSignal): Promise<Ship> {
  const response = await fetch('/api/me/ship', { signal, credentials: 'same-origin' })
  if (!response.ok) throw await refusalOf(response)
  return (await response.json()) as Ship
}

async function fly(body: { kind: 'hop'; to: string } | { kind: 'blind' }): Promise<Flown> {
  const response = await fetch('/api/me/ship/flights', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!response.ok) throw await refusalOf(response)
  return (await response.json()) as Flown
}

/**
 * Hops along a route to the star with this MusicBrainz id. Rejects with the
 * refusal the server gives: no route there from where the ship stands, or not
 * enough fuel.
 */
export function hop(mbid: string): Promise<Flown> {
  return fly({ kind: 'hop', to: mbid })
}

/** Jumps blind. How it comes out is the server's to decide. */
export function jumpBlind(): Promise<Flown> {
  return fly({ kind: 'blind' })
}

/** Where the ship is on the sky, or `null` when the sky on show does not hold its star. */
export function shipPlace(ship: Ship | null): { x: number; y: number } | null {
  if (!ship || ship.star.x === null || ship.star.y === null) return null
  return { x: ship.star.x, y: ship.star.y }
}

/** The route to a star from where the ship stands, if it has one. */
export function routeTo(ship: Ship | null, starId: number): Route | null {
  return ship?.routes.find(route => route.id === starId) ?? null
}

/** Whether the ship stands at this star. */
export function standsAt(ship: Ship | null, starId: number): boolean {
  return ship !== null && ship.star.id === starId
}

/**
 * The route to look at after the one at `after`: the unheard ones first, in
 * the order the server ranks them, then the heard ones, round again past the
 * end. `null` when the ship has no route at all.
 */
export function nextRoute(ship: Ship | null, heard: (id: number) => boolean, after: number | null): Route | null {
  if (!ship || ship.routes.length === 0) return null
  const ordered = [...ship.routes.filter(route => !heard(route.id)), ...ship.routes.filter(route => heard(route.id))]
  const at = after === null ? -1 : ordered.findIndex(route => route.id === after)
  return ordered[(at + 1) % ordered.length] ?? null
}

/** Whether the tank holds enough for a flight of this kind. */
export function affords(ship: Ship | null, kind: FlightKind): boolean {
  return ship !== null && ship.fuel >= ship.costs[kind]
}
