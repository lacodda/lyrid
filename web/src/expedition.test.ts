import { describe, expect, it } from 'vitest'

import { asksForHome, contractsToShow, echoesOf, newlyFulfilled, until, type Contract, type Expedition } from './expedition'
import type { PersonalSky } from './sky/fog'

function contract(id: number, done: boolean, progress = 0, day: string | null = null): Contract {
  return {
    id,
    kind: day === null ? 'home_sector' : 'sector',
    star: { mbid: 'm', id: 1, name: 'Home', x: 0, y: 0 },
    station: null,
    goal: 3,
    progress: done ? 3 : progress,
    reward: 10,
    day,
    due_at: day === null ? null : `${day}T23:59:59Z`,
    issued_at: '2026-11-10T10:00:00Z',
    done_at: done ? '2026-11-10T11:00:00Z' : null,
  }
}

function expedition(...contracts: Contract[]): Expedition {
  return { home: null, today: '2026-12-07', contracts }
}

const ids = (contracts: Contract[]) => contracts.map(contract => contract.id)

describe('contractsToShow', () => {
  it('shows every contract still to do: the first of the expedition and those of today', () => {
    const board = expedition(contract(1, true), contract(2, false), contract(3, false, 1, '2026-12-07'))
    expect(ids(contractsToShow(board, new Set(), new Set()))).toEqual([2, 3])
  })

  it('shows a contract fulfilled here until it is put away, and never one fulfilled before', () => {
    const done = expedition(contract(1, true))
    expect(contractsToShow(done, new Set(), new Set())).toEqual([])
    expect(ids(contractsToShow(done, new Set([1]), new Set()))).toEqual([1])
    expect(contractsToShow(done, new Set([1]), new Set([1]))).toEqual([])
  })

  it('leaves the contracts of other days off the board, done or not', () => {
    const board = expedition(contract(4, false, 0, '2026-12-06'), contract(5, true, 3, '2026-12-05'))
    expect(contractsToShow(board, new Set([5]), new Set())).toEqual([])
  })
})

describe('until', () => {
  it("says the end of a day in UTC as the reader's clock reads it", () => {
    expect(until('2026-12-08T00:00:00Z', 'en-GB', 'UTC')).toBe('00:00')
    expect(until('2026-12-08T00:00:00Z', 'en-GB', 'Asia/Kolkata')).toBe('05:30')
  })
})

describe('newlyFulfilled', () => {
  it('names the contracts that were open and are fulfilled now', () => {
    expect(newlyFulfilled(expedition(contract(1, false, 2)), expedition(contract(1, true)))).toEqual([1])
  })

  it('does not call a contract fulfilled long ago new, nor one still open', () => {
    expect(newlyFulfilled(expedition(contract(1, true)), expedition(contract(1, true)))).toEqual([])
    expect(newlyFulfilled(expedition(contract(1, false)), expedition(contract(1, false, 1)))).toEqual([])
    // The first answer of a visit has nothing before it to compare with.
    expect(newlyFulfilled(expedition(), expedition(contract(1, true)))).toEqual([])
  })
})

describe('echoesOf', () => {
  const sky: PersonalSky = {
    opened: [],
    echoes: [
      { artistId: 5, name: 'Five', x: 0, y: 0, of: [1] },
      { artistId: 6, name: 'Six', x: 0, y: 0, of: [2] },
      { artistId: 7, name: 'Seven', x: 0, y: 0, of: [1, 2] },
    ],
  }

  it('keeps the echoes the home port reflects, and only those', () => {
    expect(echoesOf(sky, 1).map(echo => echo.artistId)).toEqual([5, 7])
    expect(echoesOf(sky, null)).toEqual([])
  })
})

describe('asksForHome', () => {
  it('asks an explorer who has not set out, and nobody else', () => {
    expect(asksForHome({ mode: 'explore', home_port: null })).toBe(true)
    expect(asksForHome({ mode: 'explore', home_port: 'abc' })).toBe(false)
    expect(asksForHome({ mode: 'create', home_port: null })).toBe(false)
    expect(asksForHome({ mode: null, home_port: null })).toBe(false)
    expect(asksForHome(null)).toBe(false)
  })
})
