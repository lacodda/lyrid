import { describe, expect, it } from 'vitest'

import { radioAddress } from './api'

describe("where a radio's queue is asked for", () => {
  it('names a nebula by its name, whatever is in it', () => {
    expect(radioAddress({ kind: 'genre', name: 'Funk / Soul' }, 7)).toBe('/api/radio?name=Funk+%2F+Soul&kind=genre&seed=7')
  })

  it('names a station by its id, under the address of its dossier', () => {
    expect(radioAddress({ kind: 'label', id: 1723, name: 'Motown' }, 7)).toBe('/api/labels/1723/radio?seed=7')
    expect(radioAddress({ kind: 'scene', qid: 12439, name: 'Detroit' }, 7)).toBe('/api/scenes/12439/radio?seed=7')
  })
})
