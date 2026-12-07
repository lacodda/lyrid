import { describe, expect, it } from 'vitest'

import { holdOn, openInstruments, owns, type Economy, type Offer } from './economy'

function offer(item: Offer['item'], price: number, owned = false, requires: Offer['item'] | null = null): Offer {
  const currency = item === 'era_lens' || item === 'time_machine' ? 'research' : 'light'
  return { item, currency, price, requires, owned }
}

function economy(light: number, research: number, items: Offer[]): Economy {
  return {
    light: { earned: light, spent: 0, balance: light },
    research: { earned: research, spent: 0, balance: research },
    items,
    reach: 8,
    contracts_per_day: 1,
  }
}

describe('holdOn', () => {
  it('lets an item be bought once, after the stage before it, with enough of its own currency', () => {
    const engine = offer('engine_1', 600)
    const second = offer('engine_2', 1500, false, 'engine_1')
    const lens = offer('era_lens', 20)
    const poor = economy(500, 0, [engine, second, lens])
    expect(holdOn(poor, engine)).toBe('short')
    expect(holdOn(poor, second)).toBe('needs_earlier')
    expect(holdOn(poor, lens)).toBe('short')

    const rich = economy(5000, 20, [{ ...engine, owned: true }, second, lens])
    expect(holdOn(rich, rich.items[0] as Offer)).toBe('owned')
    expect(holdOn(rich, second)).toBeNull()
    expect(holdOn(rich, lens)).toBeNull()
  })
})

describe('openInstruments', () => {
  const bought = economy(0, 0, [offer('scanner', 300, true), offer('antenna', 600), offer('era_lens', 20, true), offer('time_machine', 30)])

  it('opens everything to a visitor and in the creative mode', () => {
    for (const mode of [undefined, null, 'create']) {
      expect(openInstruments(mode, null)).toEqual({ scanner: true, antenna: true, eraLens: true, timeMachine: true })
    }
  })

  it('opens in the exploration mode only what was bought, and nothing before the economy answers', () => {
    expect(openInstruments('explore', bought)).toEqual({ scanner: true, antenna: false, eraLens: true, timeMachine: false })
    expect(openInstruments('explore', null)).toEqual({ scanner: false, antenna: false, eraLens: false, timeMachine: false })
  })

  it('reads ownership from the catalogue the server sent', () => {
    expect(owns(bought, 'scanner')).toBe(true)
    expect(owns(bought, 'antenna')).toBe(false)
    expect(owns(null, 'scanner')).toBe(false)
  })
})
