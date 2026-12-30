/**
 * What the one player is playing, and the rules for what plays next.
 *
 * There is one player in the product, not one per card: a channel started from
 * a card keeps playing while the listener flies to another star, which is what
 * listening to the sky means. Four things can be on it — one artist's
 * channel, the radio of a nebula or of a station, the signal of the day, or a
 * signal from the dark —
 * and they differ only in what happens around the music, so they are one state
 * with four kinds.
 */

import type { RadioSource, Station } from '@/api'

export type Listening = { kind: 'channel'; station: Station } | RadioListening | SignalListening | DarkListening

export interface RadioListening {
  kind: 'radio'
  /** What it is the radio of: a nebula, a label or a scene. */
  source: RadioSource
  /** Every station queued so far, played or not, in order. */
  stations: Station[]
  /** The one playing. */
  at: number
  /** The seed of the queue being played, which also picks each upload. */
  seed: number
}

export interface SignalListening {
  kind: 'signal'
  /**
   * The day's signal and the stars behind it, the same list for everyone:
   * when a channel will not play, the next one in the list is the signal.
   */
  stations: Station[]
  at: number
  day: string
  /** Whether the listener has reached the star, which is what names it. */
  found: boolean
}

/**
 * The radio from the dark: a star of a sector this person has no thread into,
 * to be walked to by ear (ADR 0036).
 */
export interface DarkListening {
  kind: 'dark'
  /** The one picked up, and those behind it for when its channel will not play. */
  stations: Station[]
  at: number
  /** Whether the listener has reached it: until then it is faint, unnamed and nowhere on the map. */
  found: boolean
}

/** Whether this is a signal from the dark nobody has reached yet. */
export function faint(listening: Listening | null): listening is DarkListening & { found: false } {
  return listening?.kind === 'dark' && !listening.found
}

/**
 * What a signal from the dark falls back to when its channel will not play:
 * the next star behind it, or `null` to stay where it is.
 *
 * Only a star that has made no sound and that nobody has reached is swapped for
 * another. One that was playing is one somebody has been walking to, and one
 * already reached is a star they found; either taken away in the middle
 * would cost them the whole way there.
 */
export function anotherSignal(dark: DarkListening, sounded: boolean): DarkListening | null {
  if (dark.found || sounded || dark.at + 1 >= dark.stations.length) return null
  return { ...dark, at: dark.at + 1 }
}

/**
 * How long a star must really sound before it counts as heard.
 *
 * Long enough that something was listened to rather than skipped past, and the
 * length of the preview the Vision calls a scan. It runs on the player's own word
 * that it is playing, so a channel that will not play, a video held at buffering
 * and a pause all count for nothing.
 */
export const HEARD_AFTER_MS = 30_000

/** A clock that fires once, when a star has sounded for long enough in total. */
export interface HeardClock {
  /** The player says it is playing. */
  playing: () => void
  /** The player says it is doing anything else. */
  paused: () => void
  /** The player is gone. */
  stop: () => void
}

export function heardClock(fire: () => void, after = HEARD_AFTER_MS): HeardClock {
  let left = after
  let since: number | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let done = false

  const paused = () => {
    if (since !== null) left -= Date.now() - since
    since = null
    clearTimeout(timer)
  }

  return {
    playing: () => {
      if (done || since !== null) return
      since = Date.now()
      timer = setTimeout(() => {
        done = true
        fire()
      }, left)
    },
    paused,
    stop: () => {
      done = true
      paused()
    },
  }
}

/** The star the player is sounding, if anything is playing. */
export function sounding(listening: Listening | null): Station | null {
  if (!listening) return null
  if (listening.kind === 'channel') return listening.station
  return listening.stations[listening.at] ?? null
}

/**
 * The radio one station along, or `null` past either end.
 *
 * Past the end is not a stop: it is the moment to ask for more (see
 * `refill`). Before the start is simply nothing — the first station of a radio
 * has no previous one.
 */
export function stepRadio(radio: RadioListening, by: 1 | -1): RadioListening | null {
  const at = radio.at + by
  return at >= 0 && at < radio.stations.length ? { ...radio, at } : null
}

/** How many of the latest stations a fresh queue must not bring straight back. */
export const RECENT = 12

/**
 * A spent radio carried on into a fresh queue.
 *
 * The fresh queue is drawn with a new seed, so it may open on a star that has
 * just played; those are dropped from it. A roster smaller than that window
 * would drop everything, and then repeating is the only way to keep playing —
 * so the fresh queue is taken whole rather than the radio falling silent.
 */
export function refill(radio: RadioListening, fresh: readonly Station[], seed: number): RadioListening {
  const recent = new Set(radio.stations.slice(Math.max(0, radio.at + 1 - RECENT), radio.at + 1).map(station => station.id))
  const unheard = fresh.filter(station => !recent.has(station.id))
  const next = unheard.length > 0 ? unheard : [...fresh]
  return { ...radio, stations: [...radio.stations, ...next], at: radio.at + 1, seed }
}

/**
 * Whether the view follows the radio to its next station.
 *
 * Only when the card on screen is the star that was playing: a listener
 * reading along goes on to the next one, and a listener who went off to look at
 * something else is not pulled away from it. There is no setting for this —
 * where the card is says which of the two the listener is doing.
 */
export function follows(openCard: number | null, playing: Station | null): boolean {
  return openCard !== null && playing !== null && openCard === playing.id
}

/**
 * Stations in a row that may fail before a radio gives up on YouTube.
 *
 * Measured over two hundred queued stations, from a quarter of a station's
 * channels will not play embedded (Sub Pop) to more than half (Motown), where
 * eight in a row -- what this used to be -- came up on the first radio
 * tried. Twelve happens there about once in a thousand.
 */
const LOST_AFTER = 12

/**
 * Whether a radio has run out of road, given the stars that have failed since
 * something last played: `lost` is YouTube out of reach, `mute` is a radio so
 * small that every star of it has been tried and none of them plays.
 *
 * Stars rather than failures are counted, because a small radio comes round
 * again: two dead channels of three fail three times in a row without the
 * third having been asked.
 */
export function givesUp(radio: RadioListening, broken: ReadonlySet<number>): 'lost' | 'mute' | null {
  if (broken.size >= LOST_AFTER) return 'lost'
  return radio.stations.every(station => broken.has(station.id)) ? 'mute' : null
}

/**
 * The stations worth trying, each with the channels worth trying: those not
 * already known to be silent, or everything when nothing else is left.
 *
 * Whether a channel plays outside YouTube does not change from day to day, and
 * a small radio comes round to the same dead ones every few songs. Each costs
 * its whole wait again unless it is remembered.
 */
export function worthTrying(stations: readonly Station[], silent: ReadonlySet<string>): Station[] {
  const left = stations
    .map(station => ({ ...station, channels: station.channels.filter(channel => !silent.has(channel)) }))
    .filter(station => station.channels.length > 0)
  return left.length > 0 ? left : [...stations]
}

/**
 * The playlist of a channel's uploads without its Shorts.
 *
 * A channel's `UU…` playlist holds everything it has uploaded, so a radio that
 * plays one of the latest few met vertical clips in place of songs. YouTube
 * keeps the same uploads without them under `UULF…`, which it documents
 * nowhere: about a quarter of the channels that play have no such list, and
 * say so by not answering. So it is asked first and the full list stands
 * behind it (ADR 0037).
 */
export function longForm(uploads: string): string {
  return uploads.replace(/^UU/, 'UULF')
}

/**
 * The most of a star's channels a player tries. Of the canon's 1,455 stars with
 * more than one, fourteen have more than three.
 */
const MOST_CHANNELS = 3

/**
 * The lists a player asks a star for, one after another until one answers: the
 * uploads without Shorts of each of its channels, and then everything of each.
 *
 * Every channel's better list before anyone's worse one: where the first
 * channel is dead, which is why there is a second question at all, the other
 * channel's is the likelier to answer. Measured on thirty stars with two: the
 * first channel answered for fourteen, only the second for seven.
 */
export function listsOf(channels: readonly string[]): string[] {
  const tried = channels.slice(0, MOST_CHANNELS)
  return [...tried.map(longForm), ...tried]
}

/** The channel a list belongs to, by its uploads playlist. */
export function channelOf(list: string): string {
  return list.replace(/^UULF/, 'UU')
}

/**
 * The channels that were asked for everything they have and answered nothing.
 *
 * `waited` is how many of the star's lists have had their whole wait, and
 * `answered` the channels something came from, late or empty as it may have
 * been. A channel with a list still unasked, or asked a moment ago, is not
 * silent: nobody knows yet.
 */
export function unanswered(channels: readonly string[], waited: number, answered: ReadonlySet<string>): string[] {
  const asked = new Set(listsOf(channels).slice(0, waited))
  return channels.slice(0, MOST_CHANNELS).filter(channel => asked.has(longForm(channel)) && asked.has(channel) && !answered.has(channel))
}

/**
 * How long each of a star's `lists` may stay silent before the next is asked
 * for, and after the last the star is given up on: in milliseconds, counted
 * from the player being ready to be asked.
 *
 * A channel whose uploads cannot be listed -- closed, emptied, or kept from
 * embedding -- does not answer at all: no state, no error, a black box for as
 * long as anyone waits. Measured on some two hundred channels, a live one
 * answers within a second of being asked, so four seconds in all is room to
 * spare, and with so many dead ones every second here is a second of silence
 * between songs. The two lists of a channel share the four, and so do the four
 * lists of two channels: asking for the next while the last is still on its way
 * does no harm, since whichever arrives is played. No list gets less than a
 * second, so a third channel makes it six.
 *
 * On a slow network everything takes longer, and how long the player itself
 * took to load (`loaded`, in milliseconds) says how slow it is: on a throttled
 * 3G the player took 2.8 s and the list 2.3 s more. So the wait grows with it,
 * to a ceiling -- a channel that will not play is still one to leave.
 */
export function patience(loaded: number, lists: number): number[] {
  const whole = Math.min(Math.max(4_000, loaded * 4), 15_000)
  if (lists <= 2) return [whole * 0.3, whole * 0.7]
  return Array.from({ length: lists }, () => whole / 4)
}

/** How far back into a channel's uploads a radio reaches for one song. */
export const RECENT_UPLOADS = 10

/**
 * Which of a channel's uploads the radio plays: one of the latest few,
 * fixed by the queue's seed and the star.
 *
 * Not always the newest: an artist's newest upload is as often a teaser or an
 * interview as a song, and every radio of the same nebula would play the same
 * one. Not from deep in the channel either — a catalogue uploaded ten years ago
 * is where dead videos gather.
 */
export function uploadIndex(seed: number, starId: number, available: number): number {
  const span = Math.min(available, RECENT_UPLOADS)
  if (span <= 1) return 0
  let hash = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(starId, 0xc2b2ae35)
  hash = Math.imul(hash ^ (hash >>> 15), 0x2c1b3c6d)
  hash ^= hash >>> 13
  return (hash >>> 0) % span
}

/**
 * The listener's own calendar day, `YYYY-MM-DD`.
 *
 * Local rather than UTC: the signal of the day turns over at the listener's
 * midnight. A listener in the evening of the Americas asking in UTC would be
 * handed tomorrow's signal.
 */
export function localDay(now: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${String(now.getFullYear())}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

/** A seed for a new queue: 32 bits, well inside what a URL and a u64 carry. */
export function newSeed(): number {
  return Math.floor(Math.random() * 2 ** 32)
}
