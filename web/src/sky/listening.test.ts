import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Station } from '@/api'
import {
  anotherSignal,
  channelOf,
  type DarkListening,
  faint,
  follows,
  givesUp,
  HEARD_AFTER_MS,
  heardClock,
  listsOf,
  localDay,
  longForm,
  patience,
  RECENT,
  RECENT_UPLOADS,
  refill,
  sounding,
  stepRadio,
  unanswered,
  type RadioListening,
  uploadIndex,
  worthTrying,
} from './listening'

const station = (id: number): Station => ({ id, mbid: `mbid-${String(id)}`, name: `Star ${String(id)}`, x: id, y: -id, channels: [`UU${String(id)}`] })

const radio = (ids: number[], at: number): RadioListening => ({
  kind: 'radio',
  source: { name: 'Soul', kind: 'style' },
  stations: ids.map(station),
  at,
  seed: 1,
})

describe('what the player is sounding', () => {
  it('is the station a radio is at', () => {
    expect(sounding(radio([1, 2, 3], 1))?.id).toBe(2)
    expect(sounding(null)).toBeNull()
  })
})

describe('a signal from the dark', () => {
  it('is faint until it is reached, and nothing else ever is', () => {
    const dark = { kind: 'dark', stations: [station(4)], at: 0 } as const
    expect(faint({ ...dark, stations: [...dark.stations], found: false })).toBe(true)
    expect(faint({ ...dark, stations: [...dark.stations], found: true })).toBe(false)
    expect(faint({ kind: 'signal', stations: [station(4)], at: 0, day: '2026-12-09', found: false })).toBe(false)
    expect(faint(radio([1], 0))).toBe(false)
    expect(faint(null)).toBe(false)
  })
})

describe('a signal from the dark that will not play', () => {
  const dark: DarkListening = { kind: 'dark', stations: [station(4), station(5)], at: 0, found: false }

  it('gives way to the next one before it has made a sound', () => {
    expect(anotherSignal(dark, false)?.at).toBe(1)
  })

  it('stays once it has sounded, since somebody is walking to it', () => {
    expect(anotherSignal(dark, true)).toBeNull()
  })

  it('stays once it has been reached', () => {
    expect(anotherSignal({ ...dark, found: true }, false)).toBeNull()
  })

  it('stays when there is nothing behind it', () => {
    expect(anotherSignal({ ...dark, at: 1 }, false)).toBeNull()
  })
})

describe('stepping through a radio', () => {
  it('moves one station at a time and stops at either end', () => {
    expect(stepRadio(radio([1, 2, 3], 0), 1)?.at).toBe(1)
    expect(stepRadio(radio([1, 2, 3], 2), 1)).toBeNull()
    expect(stepRadio(radio([1, 2, 3], 0), -1)).toBeNull()
  })
})

describe('carrying a spent radio into a fresh queue', () => {
  it('drops the stars that have just played', () => {
    const next = refill(radio([1, 2, 3], 2), [3, 4, 2, 5].map(station), 9)
    expect(next.stations.slice(3).map(s => s.id)).toEqual([4, 5])
    // The first of the fresh stations is the one that plays next.
    expect(sounding(next)?.id).toBe(4)
    expect(next.seed).toBe(9)
  })

  it('forgets what played long enough ago', () => {
    // A star heard more than a window ago may come round again: a radio of a
    // modest nebula would otherwise run dry.
    const played = Array.from({ length: RECENT + 5 }, (_, index) => index + 1)
    const next = refill(radio(played, played.length - 1), [1, played.length].map(station), 2)
    expect(next.stations.slice(played.length).map(s => s.id)).toEqual([1])
  })

  it('repeats rather than falling silent in a nebula smaller than the window', () => {
    const next = refill(radio([1, 2], 1), [2, 1].map(station), 3)
    expect(next.stations.slice(2).map(s => s.id)).toEqual([2, 1])
  })
})

describe('when a radio gives up', () => {
  it('carries on past a few dead channels, and stops when YouTube is out of reach', () => {
    const wide = radio(
      Array.from({ length: 50 }, (_, index) => index + 1),
      0
    )
    const first = (count: number) => new Set(wide.stations.slice(0, count).map(s => s.id))
    expect(givesUp(wide, first(11))).toBeNull()
    expect(givesUp(wide, first(12))).toBe('lost')
  })

  it('stops once every star of a small one has been tried, and not before', () => {
    // Queued twice over, as a roster smaller than the window is: the third
    // star is what decides, however many times the other two come round.
    const small = radio([1, 2, 3, 1, 2, 3], 4)
    expect(givesUp(small, new Set([1, 2]))).toBeNull()
    expect(givesUp(small, new Set([1, 2, 3]))).toBe('mute')
  })
})

describe('the channels known to be silent', () => {
  it('are passed over while there is anything else to play', () => {
    expect(worthTrying([1, 2, 3].map(station), new Set(['UU2'])).map(s => s.id)).toEqual([1, 3])
  })

  it('leave a star the channels that are left', () => {
    const two = { ...station(1), channels: ['UUdead', 'UUlive'] }
    expect(worthTrying([two], new Set(['UUdead']))[0]?.channels).toEqual(['UUlive'])
  })

  it('are tried again rather than leaving a radio with nothing', () => {
    const two = { ...station(1), channels: ['UU1', 'UUtoo'] }
    expect(worthTrying([two, station(2)], new Set(['UU1', 'UUtoo', 'UU2']))).toEqual([two, station(2)])
  })
})

describe('the lists a star is asked for', () => {
  it('asks for the uploads without Shorts by the same channel id', () => {
    expect(longForm('UUBVqdwqJHO5fSQskJb8BljA')).toBe('UULFBVqdwqJHO5fSQskJb8BljA')
    // Only the prefix: a channel id may well hold the letters again.
    expect(longForm('UUaaUUaaUUaaUUaaUUaaUUaa')).toBe('UULFaaUUaaUUaaUUaaUUaaUUaa')
  })

  it('are the better list of every channel first, and three channels at the most', () => {
    expect(listsOf(['UUa', 'UUb'])).toEqual(['UULFa', 'UULFb', 'UUa', 'UUb'])
    expect(listsOf(['UUa', 'UUb', 'UUc', 'UUd'])).toEqual(['UULFa', 'UULFb', 'UULFc', 'UUa', 'UUb', 'UUc'])
    expect(channelOf('UULFa')).toBe('UUa')
    expect(channelOf('UUa')).toBe('UUa')
  })

  it('call a channel silent once both of its own were waited out, and not before', () => {
    const nothing = new Set<string>()
    expect(unanswered(['UUa', 'UUb'], 2, nothing)).toEqual([])
    expect(unanswered(['UUa', 'UUb'], 3, nothing)).toEqual(['UUa'])
    expect(unanswered(['UUa', 'UUb'], 4, nothing)).toEqual(['UUa', 'UUb'])
    // An answer that came late, or an empty one, is an answer.
    expect(unanswered(['UUa', 'UUb'], 4, new Set(['UUa']))).toEqual(['UUb'])
    // A fourth channel was never asked, so nothing is known of it.
    expect(unanswered(['UUa', 'UUb', 'UUc', 'UUd'], 6, nothing)).toEqual(['UUa', 'UUb', 'UUc'])
  })

  it('cost a dead star less than the one list did', () => {
    const total = (waits: number[]) => waits.reduce((sum, wait) => sum + wait, 0)
    const one = patience(350, 2)
    expect(total(one)).toBe(4_000)
    expect(total(patience(350, 4)), 'a second channel costs no more').toBe(4_000)
    // The slowest live answer measured, for each list, came within a second.
    for (const lists of [2, 4, 6]) {
      const waits = patience(350, lists)
      expect(waits).toHaveLength(lists)
      expect(Math.min(...waits)).toBeGreaterThanOrEqual(1_000)
    }
  })

  it('waits longer where the player itself was slow to load, up to a ceiling', () => {
    // Throttled 3G: the list came 2.3 s after a player that took 2.8.
    expect(patience(2_800, 2)[0]).toBeGreaterThan(2_400)
    expect(patience(2_800, 4)[0]).toBeGreaterThan(2_400)
    const [long = 0, all = 0] = patience(17_000, 2)
    expect(long + all).toBe(15_000)
  })
})

describe('whether the view follows the radio', () => {
  it('follows only a listener whose open card is the star that was playing', () => {
    expect(follows(7, station(7))).toBe(true)
    expect(follows(8, station(7))).toBe(false)
    expect(follows(null, station(7))).toBe(false)
    expect(follows(7, null)).toBe(false)
  })
})

describe('which upload the radio plays', () => {
  it('stays within the latest few, and within what the channel has', () => {
    for (let seed = 0; seed < 200; seed += 1) {
      expect(uploadIndex(seed, 54, 200)).toBeLessThan(RECENT_UPLOADS)
      expect(uploadIndex(seed, 54, 3)).toBeLessThan(3)
      expect(uploadIndex(seed, 54, 1)).toBe(0)
      expect(uploadIndex(seed, 54, 0)).toBe(0)
    }
  })

  it('is fixed by the seed and the star, and moves when either does', () => {
    expect(uploadIndex(5, 54, 50)).toBe(uploadIndex(5, 54, 50))
    const bySeed = new Set(Array.from({ length: 40 }, (_, seed) => uploadIndex(seed, 54, 50)))
    const byStar = new Set(Array.from({ length: 40 }, (_, star) => uploadIndex(5, star, 50)))
    // Not the newest upload every time, which is what a constant would give.
    expect(bySeed.size).toBeGreaterThan(5)
    expect(byStar.size).toBeGreaterThan(5)
  })
})

describe("the listener's day", () => {
  it('is the local calendar date, padded', () => {
    expect(localDay(new Date(2026, 8, 5, 23, 59))).toBe('2026-09-05')
    expect(localDay(new Date(2026, 11, 31, 0, 1))).toBe('2026-12-31')
  })
})

describe('the clock that says a star was heard', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('fires once the star has sounded for long enough, and only once', () => {
    const fire = vi.fn()
    const clock = heardClock(fire)
    clock.playing()
    vi.advanceTimersByTime(HEARD_AFTER_MS - 1)
    expect(fire).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(fire).toHaveBeenCalledOnce()

    // A video that ends and starts again is the same star, already heard.
    clock.paused()
    clock.playing()
    vi.advanceTimersByTime(HEARD_AFTER_MS * 2)
    expect(fire).toHaveBeenCalledOnce()
  })

  it('counts sound and not time: a pause holds it', () => {
    const fire = vi.fn()
    const clock = heardClock(fire)
    clock.playing()
    vi.advanceTimersByTime(10_000)
    clock.paused()
    vi.advanceTimersByTime(HEARD_AFTER_MS * 10)
    expect(fire).not.toHaveBeenCalled()

    clock.playing()
    vi.advanceTimersByTime(HEARD_AFTER_MS - 10_000 - 1)
    expect(fire).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(fire).toHaveBeenCalledOnce()
  })

  it('does not start over when the player says it is playing twice', () => {
    const fire = vi.fn()
    const clock = heardClock(fire)
    clock.playing()
    vi.advanceTimersByTime(20_000)
    clock.playing()
    vi.advanceTimersByTime(HEARD_AFTER_MS - 20_000)
    expect(fire).toHaveBeenCalledOnce()

    // And it has not left a second timer behind to fire later.
    vi.advanceTimersByTime(HEARD_AFTER_MS)
    expect(fire).toHaveBeenCalledOnce()
  })

  it('never fires for a player that never plays', () => {
    const fire = vi.fn()
    const clock = heardClock(fire)
    clock.paused()
    vi.advanceTimersByTime(HEARD_AFTER_MS * 10)
    expect(fire).not.toHaveBeenCalled()
  })

  it('never fires once the player is gone', () => {
    const fire = vi.fn()
    const clock = heardClock(fire)
    clock.playing()
    vi.advanceTimersByTime(HEARD_AFTER_MS - 1)
    clock.stop()
    vi.advanceTimersByTime(HEARD_AFTER_MS)
    expect(fire).not.toHaveBeenCalled()

    clock.playing()
    vi.advanceTimersByTime(HEARD_AFTER_MS)
    expect(fire).not.toHaveBeenCalled()
  })
})
