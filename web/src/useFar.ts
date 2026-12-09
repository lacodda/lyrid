import { useCallback, useEffect, useMemo, useState } from 'react'

import { fetchProbes, fetchTelescope, nextReading, sendProbe, takeLook, type Look, type Point, type Probes, type Telescope } from '@/far'
import { retrying } from '@/retry'

/** The far instruments of the person signed in, and using them. */
export interface Far {
  telescope: Telescope | null
  probes: Probes | null
  /** Takes a look, and keeps it with the others. Rejects with the server's refusal. */
  look: (at: Point) => Promise<Look>
  /** Sends a probe. Rejects with the server's refusal. */
  send: (at: Point) => Promise<Probes>
  /** Asks again for the bay, which a purchase changes. */
  refreshProbes: () => void
}

/** The least wait before asking what a probe has read, so a clock that is off does not ask in a loop. */
const SOONEST_MS = 5_000

/**
 * The telescope's looks and the probes, kept with the account they belong to:
 * signing in as someone else must not show the last person's dark for the
 * moment before the next answer arrives.
 *
 * A probe reads on the clock and not on a request, so while one is out the
 * server is asked again just after it reads each star.
 */
export function useFar(person: number | null, launched: boolean): Far {
  const [heldTelescope, setHeldTelescope] = useState<{ user: number; telescope: Telescope } | null>(null)
  const [heldProbes, setHeldProbes] = useState<{ user: number; probes: Probes } | null>(null)

  const readProbes = useCallback(
    (signal?: AbortSignal) => {
      if (person === null) return
      retrying(() => fetchProbes(signal), signal).then(probes => setHeldProbes({ user: person, probes }), () => undefined)
    },
    [person]
  )
  const refreshProbes = useCallback(() => readProbes(), [readProbes])

  useEffect(() => {
    if (!launched || person === null) return
    const abort = new AbortController()
    retrying(() => fetchTelescope(abort.signal), abort.signal).then(telescope => setHeldTelescope({ user: person, telescope }), () => undefined)
    readProbes(abort.signal)
    return () => abort.abort()
  }, [launched, person, readProbes])

  const telescope = launched && heldTelescope?.user === person ? heldTelescope.telescope : null
  const probes = launched && heldProbes?.user === person ? heldProbes.probes : null

  useEffect(() => {
    const next = nextReading(probes)
    if (next === null) return
    const abort = new AbortController()
    const timer = window.setTimeout(() => readProbes(abort.signal), Math.max(SOONEST_MS, next - Date.now() + 1_000))
    return () => {
      abort.abort()
      window.clearTimeout(timer)
    }
  }, [probes, readProbes])

  const look = useCallback(
    async (at: Point) => {
      const seen = await takeLook(at)
      setHeldTelescope(held =>
        held && held.user === person ? { ...held, telescope: { ...held.telescope, looks: [...held.telescope.looks, seen] } } : held
      )
      return seen
    },
    [person]
  )
  const send = useCallback(
    async (at: Point) => {
      const next = await sendProbe(at)
      if (person !== null) setHeldProbes({ user: person, probes: next })
      return next
    },
    [person]
  )

  return useMemo(() => ({ telescope, probes, look, send, refreshProbes }), [telescope, probes, look, send, refreshProbes])
}
