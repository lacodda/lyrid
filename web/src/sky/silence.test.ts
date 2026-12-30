import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { forgetSilent, foundSilent, openedByNumber, rememberSilent, reportSilent, silentChannels } from './silence'

const DAY = 24 * 60 * 60 * 1000

/** A browser's storage, as much of it as this code uses. */
function storage(held = new Map<string, string>()): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> {
  return {
    getItem: key => held.get(key) ?? null,
    setItem: (key, value) => void held.set(key, value),
    removeItem: key => void held.delete(key),
  }
}

beforeEach(() => {
  vi.stubGlobal('window', { localStorage: storage() })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the channels a browser remembers as silent', () => {
  it('are passed over for a month, from the last time they were', () => {
    rememberSilent(['UUa', 'UUb'], 0)
    rememberSilent(['UUa'], 20 * DAY)
    expect(silentChannels(29 * DAY)).toEqual(new Set(['UUa', 'UUb']))
    expect(silentChannels(30 * DAY)).toEqual(new Set(['UUa']))
    expect(silentChannels(50 * DAY)).toEqual(new Set())
  })

  it('leave when one plays after all', () => {
    rememberSilent(['UUa', 'UUb'], 0)
    forgetSilent('UUa', DAY)
    expect(silentChannels(DAY)).toEqual(new Set(['UUb']))
  })

  it('are the newest two thousand', () => {
    rememberSilent(
      Array.from({ length: 2_500 }, (_, index) => `UU${String(index)}`),
      0
    )
    const held = silentChannels(DAY)
    expect(held.size).toBe(2_000)
    expect(held.has('UU499')).toBe(false)
    expect(held.has('UU2499')).toBe(true)
  })

  it('are none where storage is refused or holds something else', () => {
    for (const written of ['not json', '{"channel":"UUa"}', '[{"channel":"UUa"},{"at":1},null,"UUa"]']) {
      window.localStorage.setItem('lyrid.silent', written)
      expect(silentChannels(1)).toEqual(new Set())
    }
    vi.stubGlobal('window', {
      get localStorage(): Storage {
        throw new Error('refused')
      },
    })
    expect(silentChannels()).toEqual(new Set())
    expect(() => {
      rememberSilent(['UUa'])
    }).not.toThrow()
  })
})

describe('the channels called silent once something plays', () => {
  it('are those waited for in vain, and not the ones known already', () => {
    expect(foundSilent(new Set(['UUa', 'UUb']), new Set(['UUb']), ['UUc'])).toEqual(['UUa'])
  })

  it('leave out every channel of the star that answered late and plays', () => {
    expect(foundSilent(new Set(['UUa', 'UUb', 'UUc']), new Set(), ['UUa', 'UUb'])).toEqual(['UUc'])
  })
})

describe('a page opened by a number', () => {
  it('is told from one opened by a name', () => {
    expect(['192.0.2.7', '127.0.0.1', '[2001:db8::7]'].map(openedByNumber)).toEqual([true, true, true])
    expect(['localhost', 'stand', 'lyrid.example', '7.example'].map(openedByNumber)).toEqual([false, false, false, false])
  })
})

describe('the report', () => {
  it('names the channels, no more of them than the server takes', async () => {
    const asked = vi.fn<typeof fetch>(() => Promise.resolve(new Response(null, { status: 204 })))
    vi.stubGlobal('fetch', asked)
    await reportSilent(Array.from({ length: 70 }, (_, index) => `UU${String(index)}`))
    const [address, options] = asked.mock.calls[0] ?? []
    expect(address).toBe('/api/me/silent-channels')
    const body = JSON.parse(String(options?.body)) as { channels: string[] }
    expect(body.channels).toHaveLength(64)
  })
})
