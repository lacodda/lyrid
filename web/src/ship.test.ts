import { describe, expect, it } from 'vitest'

import { affords, nextRoute, routeTo, shipPlace, standsAt, type Ship } from './ship'

const route = (id: number) => ({ id, mbid: `mbid-${String(id)}`, x: id, y: -id })

const ship: Ship = {
  star: { mbid: 'mbid-1', id: 1, name: 'Home', x: 10, y: 20 },
  fuel: 3,
  tank: 12,
  costs: { hop: 1, blind: 4 },
  reach: 8,
  routes: [route(2), route(3), route(4)],
  last: null,
}

describe('the ship', () => {
  it('is on the sky where its star is, and nowhere when the sky does not hold it', () => {
    expect(shipPlace(ship)).toEqual({ x: 10, y: 20 })
    expect(shipPlace({ ...ship, star: { ...ship.star, x: null, y: null } })).toBeNull()
    expect(shipPlace(null)).toBeNull()
  })

  it('knows the star it stands at and the stars it has a route to', () => {
    expect(standsAt(ship, 1)).toBe(true)
    expect(standsAt(ship, 2)).toBe(false)
    expect(routeTo(ship, 3)?.mbid).toBe('mbid-3')
    expect(routeTo(ship, 1)).toBeNull()
    expect(routeTo(null, 3)).toBeNull()
  })

  it('affords a flight only with the fuel for it', () => {
    expect(affords(ship, 'hop')).toBe(true)
    expect(affords(ship, 'blind')).toBe(false)
    expect(affords({ ...ship, fuel: 4 }, 'blind')).toBe(true)
    expect(affords({ ...ship, fuel: 0 }, 'hop')).toBe(false)
    expect(affords(null, 'hop')).toBe(false)
  })
})

describe('the next route', () => {
  const heard = (id: number) => id === 2

  it('offers the unheard routes first, then the heard ones, and round again', () => {
    expect(nextRoute(ship, heard, null)?.id).toBe(3)
    expect(nextRoute(ship, heard, 3)?.id).toBe(4)
    expect(nextRoute(ship, heard, 4)?.id).toBe(2)
    expect(nextRoute(ship, heard, 2)?.id).toBe(3)
  })

  it('starts again from the first when the last one shown is no longer a route', () => {
    expect(nextRoute(ship, heard, 99)?.id).toBe(3)
  })

  it('has nothing to offer without routes', () => {
    expect(nextRoute({ ...ship, routes: [] }, heard, null)).toBeNull()
    expect(nextRoute(null, heard, null)).toBeNull()
  })
})
