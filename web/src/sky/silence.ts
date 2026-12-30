/**
 * The channels that do not play here: what this browser remembers of them, and
 * telling the server.
 *
 * One channel in five does not play outside YouTube, and each costs a listener
 * four seconds of silence to find out. So one found silent is
 * passed over for a month in this browser, whoever is signed in, and reported
 * from an account: the server takes a channel off the air once several people
 * say the same (ADR 0038). Nothing here is about the listener -- the list holds
 * channels, and not when or whether anyone wanted to hear them.
 */

import { refusalOf } from '@/refusal'

interface Remembered {
  /** The channel, by its uploads playlist. */
  channel: string
  /** Milliseconds since the epoch. */
  at: number
}

const KEY = 'lyrid.silent'

/** How long a silent channel is passed over before it is tried again: as long as the server believes a report. */
const PASSED_OVER_MS = 30 * 24 * 60 * 60 * 1000

/** The most a browser keeps: the newest ones, some two hours of silence's worth. */
const MOST_REMEMBERED = 2000

/** The most channels one report names, as the server takes them. */
const MOST_REPORTED = 64

function isRemembered(value: unknown): value is Remembered {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as Record<string, unknown>
  return typeof candidate.channel === 'string' && typeof candidate.at === 'number'
}

/** What is stored and has not run out. Nothing, when storage is refused or holds what this code did not write. */
function read(now: number): Remembered[] {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(parsed) ? parsed.filter(isRemembered).filter(entry => now - entry.at < PASSED_OVER_MS) : []
  } catch {
    return []
  }
}

function write(entries: readonly Remembered[]): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(entries.slice(-MOST_REMEMBERED)))
  } catch {
    // Not remembered, so tried again: four seconds, and nothing is lost.
  }
}

/** The channels this browser found silent in the last month. */
export function silentChannels(now = Date.now()): Set<string> {
  return new Set(read(now).map(entry => entry.channel))
}

/** Remembers channels as silent, from today. */
export function rememberSilent(channels: readonly string[], now = Date.now()): void {
  const named = new Set(channels)
  if (named.size === 0) return
  write([...read(now).filter(entry => !named.has(entry.channel)), ...[...named].map(channel => ({ channel, at: now }))])
}

/** Forgets one that has played after all. */
export function forgetSilent(channel: string, now = Date.now()): void {
  const held = read(now)
  if (held.some(entry => entry.channel === channel)) write(held.filter(entry => entry.channel !== channel))
}

/**
 * The channels to call silent now that something plays: those waited for in
 * vain, less what is known already and less the channels of the star playing.
 *
 * Those may be among them. A star that answers after its wait was counted as
 * silent when the wait ran out, and here it is after all; and which of its
 * channels plays the player does not say, so none of them is called silent.
 */
export function foundSilent(waitedFor: ReadonlySet<string>, known: ReadonlySet<string>, playing: readonly string[]): string[] {
  return [...waitedFor].filter(channel => !known.has(channel) && !playing.includes(channel))
}

/**
 * Whether the page was opened by a number, `http://192.0.2.7`, and not a name.
 *
 * YouTube holds back from such a page: of the same eighty channels thirty-four
 * played there, and sixty-three on a page at `localhost`. So what stays silent
 * here says little about the channel, and is not reported.
 */
export function openedByNumber(hostname = window.location.hostname): boolean {
  return /^\d+(\.\d+){3}$/.test(hostname) || hostname.startsWith('[')
}

/** Tells the server, for the account signed in. */
export async function reportSilent(channels: readonly string[]): Promise<void> {
  const response = await fetch('/api/me/silent-channels', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ channels: channels.slice(0, MOST_REPORTED) }),
  })
  if (!response.ok) throw await refusalOf(response)
}
