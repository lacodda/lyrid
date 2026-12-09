import { describe, expect, it } from 'vitest'

import { hoursAndMinutes, lookHold, namesIn, nextReading, probeHold, probesOut, type Probe, type Probes, type Telescope } from './far'
import type { Label } from './sky/labels'

const telescope: Telescope = { price: 100, field: 120, looks: [{ x: 0, y: 0, threads: [], looked_at: '2026-12-09T10:00:00Z' }] }

/** A probe launched at noon that reads a star an hour. */
function probe(id: number, reads: number, read: number): Probe {
  const at = (hour: number) => new Date(Date.UTC(2026, 11, 9, 12 + hour)).toISOString()
  return { id, x: 0, y: 0, launched_at: at(0), reads, read, next_at: read < reads ? at(read + 1) : null, back_at: at(reads) }
}

const bay = (bays: number, probes: Probe[]): Probes => ({ bays, probes, readings: [] })

describe('whether a look can be taken', () => {
  it('refuses a field already seen before it speaks of light', () => {
    expect(lookHold(telescope, { x: 40, y: 0 }, 0)).toBe('seen')
    expect(lookHold(telescope, { x: 61, y: 0 }, 99)).toBe('short')
    expect(lookHold(telescope, { x: 61, y: 0 }, 100)).toBeNull()
  })

  it('leaves the light to the server until the economy has answered', () => {
    expect(lookHold(telescope, { x: 500, y: 0 }, null)).toBeNull()
  })
})

describe('whether a probe can be sent', () => {
  it('needs a bay, and a probe in it', () => {
    expect(probeHold(bay(0, []))).toBe('no_bay')
    expect(probeHold(bay(1, []))).toBeNull()
    expect(probeHold(bay(1, [probe(1, 8, 3)]))).toBe('out')
    expect(probeHold(bay(1, [probe(1, 8, 8)]))).toBeNull()
    expect(probeHold(bay(2, [probe(2, 8, 0), probe(1, 8, 3)]))).toBe('out')
    expect(probeHold(bay(2, [probe(2, 8, 0), probe(1, 8, 8)]))).toBeNull()
  })

  it('names the one back first, whichever was sent first', () => {
    expect(probesOut(bay(2, [probe(2, 8, 1), probe(1, 3, 1)])).map(out => out.id)).toEqual([1, 2])
  })
})

describe('when to ask again', () => {
  it('is the soonest star any probe will read, and never once all are back', () => {
    expect(nextReading(bay(2, [probe(2, 8, 4), probe(1, 8, 1)]))).toBe(Date.UTC(2026, 11, 9, 14))
    expect(nextReading(bay(1, [probe(1, 8, 8)]))).toBeNull()
    expect(nextReading(null)).toBeNull()
  })
})

describe('a wait in words', () => {
  it('rounds up to the minute and never says none', () => {
    expect(hoursAndMinutes(60_000 * 130)).toEqual({ hours: 2, minutes: 10 })
    expect(hoursAndMinutes(61_000)).toEqual({ hours: 0, minutes: 2 })
    expect(hoursAndMinutes(-5_000)).toEqual({ hours: 0, minutes: 1 })
  })
})

describe('what a look says in words', () => {
  const label = (name: string, kind: Label['kind'], x: number, members: number): Label => ({ name, kind, x, y: 0, members })

  it('names the largest of what is written in the field, once each', () => {
    const labels = [
      label('Dub Techno', 'style', 10, 40),
      label('Electronic', 'genre', 0, 900),
      label('House', 'style', 119, 300),
      label('Electronic', 'style', 5, 20),
      label('Ambient', 'style', -20, 200),
      label('Rock', 'genre', 121, 5000),
    ]
    expect(namesIn(labels, { x: 0, y: 0 }, 120)).toEqual(['Electronic', 'House', 'Ambient'])
    expect(namesIn(labels, { x: -900, y: 0 }, 120)).toEqual([])
  })
})
