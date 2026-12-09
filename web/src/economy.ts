/**
 * The economy, as the browser sees it: the light and research a person in the
 * exploration mode has to spend, what there is to buy, and buying it.
 *
 * The server works out every number here -- light from the ledger, research
 * from the contracts fulfilled, both less what was bought (ADR 0035) -- and
 * refuses what cannot be bought. This file only reads it, and says which of
 * the observer's instruments are open to whom.
 */

import { refusalOf } from '@/refusal'

/** What there is to buy: the ship's upgrades, bought with light, and the lenses, bought with research. */
export type Item =
  | 'scanner'
  | 'engine_1'
  | 'engine_2'
  | 'antenna'
  | 'probe_1'
  | 'probe_2'
  | 'hold_1'
  | 'hold_2'
  | 'era_lens'
  | 'time_machine'

export type Currency = 'light' | 'research'

export interface Account {
  earned: number
  spent: number
  balance: number
}

export interface Offer {
  item: Item
  currency: Currency
  price: number
  /** The item to buy first, or `null`. */
  requires: Item | null
  owned: boolean
}

export interface Economy {
  light: Account
  research: Account
  /** The catalogue, in the order the server lists it: upgrades, then lenses. */
  items: Offer[]
  /** How many routes the drive reaches from a star. */
  reach: number
  /** How many contracts a day's board holds. */
  contracts_per_day: number
}

export async function fetchEconomy(signal?: AbortSignal): Promise<Economy> {
  const response = await fetch('/api/me/economy', { signal, credentials: 'same-origin' })
  if (!response.ok) throw await refusalOf(response)
  return (await response.json()) as Economy
}

/**
 * Buys an item, and answers with the economy after it. Rejects with the
 * refusal the server gives: bought already, the stage before it first, or not
 * enough to pay.
 */
export async function buy(item: Item): Promise<Economy> {
  const response = await fetch('/api/me/economy/purchases', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ item }),
  })
  if (!response.ok) throw await refusalOf(response)
  return (await response.json()) as Economy
}

/** Why an offer cannot be bought now, or `null` when it can. */
export type Hold = 'owned' | 'needs_earlier' | 'short'

export function holdOn(economy: Economy, offer: Offer): Hold | null {
  if (offer.owned) return 'owned'
  if (offer.requires !== null && !owns(economy, offer.requires)) return 'needs_earlier'
  if (economy[offer.currency].balance < offer.price) return 'short'
  return null
}

export function owns(economy: Economy | null, item: Item): boolean {
  return economy?.items.some(offer => offer.item === item && offer.owned) ?? false
}

/** The observer's instruments the economy gates, and whether each is open. */
export interface Open {
  /** The spectrum on a star's card. */
  scanner: boolean
  /** The signal of the day, and the radio from the dark. */
  antenna: boolean
  /** The colours of the eras. */
  eraLens: boolean
  /** The sky as it was in a year. */
  timeMachine: boolean
}

const ALL_OPEN: Open = { scanner: true, antenna: true, eraLens: true, timeMachine: true }

/**
 * Which instruments are open. Everything for a visitor and in the creative
 * mode, which has the whole sky and every lens from the start; in the
 * exploration mode, what has been bought -- and nothing before the economy has
 * answered, so an instrument never shows and then goes.
 */
export function openInstruments(mode: string | null | undefined, economy: Economy | null): Open {
  if (mode !== 'explore') return ALL_OPEN
  return {
    scanner: owns(economy, 'scanner'),
    antenna: owns(economy, 'antenna'),
    eraLens: owns(economy, 'era_lens'),
    timeMachine: owns(economy, 'time_machine'),
  }
}
