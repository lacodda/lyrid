import { afterEach, describe, expect, it, vi } from 'vitest'

import en from '@/i18n/locales/en.json'
import ru from '@/i18n/locales/ru.json'
import { SKY_FAILURES, SkyFailure, failureKey, skyFailureOf, type SkyFailureCode } from './failure'
import { fetchSky } from './tiles'

/** The message a catalogue has under a dotted key, or nothing. */
function message(catalogue: unknown, key: string): unknown {
  return key.split('.').reduce<unknown>((at, part) => (typeof at === 'object' && at !== null ? (at as Record<string, unknown>)[part] : undefined), catalogue)
}

describe('a failure of the sky', () => {
  it('has words in every language for every code', () => {
    // The key is built from the code at runtime, which the locale check
    // cannot read: a code without a message would reach the reader as
    // `sky.failure.graphics`.
    for (const code of SKY_FAILURES) {
      expect(message(en, failureKey(code)), `en ${code}`).toEqual(expect.any(String))
      expect(message(ru, failureKey(code)), `ru ${code}`).toEqual(expect.any(String))
    }
  })

  it('keeps its own code, and makes anything else unknown with its detail', () => {
    const own = new SkyFailure('no-webgl2', 'WebGL2 is not available')
    expect(skyFailureOf(own)).toBe(own)
    const other = skyFailureOf(new TypeError('x is undefined'))
    expect(other.code).toBe('unknown')
    expect(other.message).toBe('TypeError: x is undefined')
  })
})

describe('reading the manifest', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  /** The code `fetchSky` fails with when `fetch` does what `answer` does. */
  async function failsWith(answer: () => Promise<Response>): Promise<SkyFailureCode> {
    vi.stubGlobal('fetch', vi.fn(answer))
    try {
      await fetchSky('/tiles')
    } catch (cause) {
      if (cause instanceof SkyFailure) return cause.code
      throw cause
    }
    throw new Error('fetchSky did not fail')
  }

  it('says a stand with no sky has not built it, and tells the console how', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response('', { status: 404 }))))
    const failure = await fetchSky('/tiles').catch((cause: unknown) => cause)
    expect(failure).toBeInstanceOf(SkyFailure)
    expect((failure as SkyFailure).code).toBe('not-built')
    expect((failure as SkyFailure).message).toContain('lyrid layout --tiles')
  })

  it('says a stand that does not answer is out of reach', async () => {
    expect(await failsWith(() => Promise.reject(new TypeError('Failed to fetch')))).toBe('unreachable')
    expect(await failsWith(() => Promise.resolve(new Response('', { status: 502 })))).toBe('unreachable')
  })

  it('says an answer that is not a sky cannot be read', async () => {
    expect(await failsWith(() => Promise.resolve(new Response('<!doctype html>', { status: 200 })))).toBe('unreadable')
    expect(await failsWith(() => Promise.resolve(Response.json({ min_x: 0 })))).toBe('unreadable')
    expect(await failsWith(() => Promise.resolve(new Response('', { status: 403 })))).toBe('unreadable')
  })

  it('reads a sky that is one', async () => {
    const sky = { min_x: -1, min_y: -1, max_x: 1, max_y: 1, max_level: 3, record_bytes: 20 }
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(Response.json(sky))))
    await expect(fetchSky('/tiles')).resolves.toEqual(sky)
  })

  it('passes an abort on as it came', async () => {
    const abort = new AbortController()
    abort.abort()
    const cancelled = new DOMException('aborted', 'AbortError')
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(cancelled)))
    await expect(fetchSky('/tiles', abort.signal)).rejects.toBe(cancelled)
  })
})
