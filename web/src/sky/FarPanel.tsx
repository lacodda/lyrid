import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from 'dowel-ui'

import { Button } from '@/components/ui/button'
import { panelVariants, SectionLabel } from '@/components/ui/panel'
import { hoursAndMinutes, lookHold, probeHold, probesOut, type Point, type Probe, type Probes, type Telescope } from '@/far'

interface Props {
  telescope: Telescope
  /** `null` until the bay has answered. */
  probes: Probes | null
  /** Where both instruments point: the middle of the clear sky. */
  at: Point
  /** The light there is to spend, once the economy has answered. */
  light: number | null
  /** Which of the two is on its way to the server. */
  busy: 'look' | 'probe' | null
  /** What the last look showed or the last probe set out to do, or why not. */
  note: string | null
  onLook: () => void
  onProbe: () => void
  /** Rings what a probe has read, and frames it. */
  onShow: (probe: Probe) => void
  /** Opens the ship's upgrades, where the probe bay is bought. */
  onUpgrades: (() => void) | null
  onClose: () => void
  className?: string
}

/** How many probes the panel speaks of: as many as the largest bay sends. */
const SPOKEN_OF = 2

/**
 * The telescope, raised: what it points at, a look for light, and the probes.
 *
 * Both instruments point at one place, the middle of the clear sky, which the
 * ring on the sky marks: the sky is moved under them rather than a place picked
 * on it, so the arrows of the compass aim them as well as a finger does. The
 * ring is the field a look shows (ADR 0036).
 *
 * Its own panel over the sky rather than lines in the ship's: on a phone the
 * ship is in the menu sheet, and nobody can aim at a sky under a sheet. It shows
 * the light there is, because the ship's panel is out of sight while it is up.
 */
export function FarPanel({ telescope, probes, at, light, busy, note, onLook, onProbe, onShow, onUpgrades, onClose, className }: Props) {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? 'en'
  const now = useNow()

  const look = lookHold(telescope, at, light)
  const price = telescope.price.toLocaleString(locale)
  let lookReason: string | undefined
  if (look === 'seen') lookReason = t('far.seen')
  else if (look === 'short') lookReason = t('far.short', { number: (telescope.price - (light ?? 0)).toLocaleString(locale) })

  const probe = probes && probeHold(probes)
  const back = probes ? probesOut(probes)[0] : undefined
  const spoken = probes?.probes.slice(0, SPOKEN_OF) ?? []

  return (
    <section className={cn(panelVariants({ variant: 'glass' }), 'flex w-64 flex-col gap-1.5 p-2', className)} aria-labelledby="far-heading">
      <div className="flex items-center justify-between gap-2">
        <SectionLabel id="far-heading" className="text-dim">
          {t('far.heading')}
        </SectionLabel>
        {light !== null && <span className="ml-auto text-2xs text-light">{t('ship.light', { number: light.toLocaleString(locale) })}</span>}
        <Button variant="icon" size="icon-sm" onClick={onClose} aria-label={t('far.close')}>
          ×
        </Button>
      </div>
      <p className="m-0 text-2xs leading-relaxed text-dim">{t('far.aim')}</p>

      <div className="flex flex-wrap gap-1.5">
        <Button
          size="sm"
          variant="primary"
          disabled={busy !== null || look !== null}
          disabledReason={lookReason ?? t('far.looking')}
          onClick={onLook}
          aria-label={t('far.lookLabel', { number: price })}
        >
          {busy === 'look' ? t('far.looking') : t('far.look', { number: price })}
        </Button>
        {probe === 'no_bay' ? (
          // Without a bay there is nothing to send; the button says so and
          // leads to where one is bought.
          <Button size="sm" disabled={!onUpgrades} disabledReason={t('far.needsBay')} onClick={onUpgrades ?? undefined}>
            {t('far.probeLocked')}
          </Button>
        ) : (
          <Button
            size="sm"
            disabled={busy !== null || !probes || probe !== null}
            disabledReason={back ? t('far.allOut', { time: duration(Date.parse(back.back_at) - now, t) }) : t('far.sending')}
            onClick={onProbe}
          >
            {busy === 'probe' ? t('far.sending') : t('far.send')}
          </Button>
        )}
      </div>
      {/* Right after a look the note says what it showed, and "already looked"
          beside it would read as a refusal. */}
      {lookReason !== undefined && (look === 'short' || !note) && <p className="m-0 text-2xs text-dim">{lookReason}</p>}

      {spoken.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-1 p-0" aria-label={t('far.probes')}>
          {spoken.map(sent => (
            <li key={sent.id} className="flex items-center justify-between gap-2 text-2xs text-dim">
              <span className="min-w-0">
                {sent.next_at === null
                  ? t('far.back', { count: sent.read })
                  : t('far.reading', { read: sent.read, reads: sent.reads, time: duration(Date.parse(sent.next_at) - now, t) })}
              </span>
              {sent.read > 0 && (
                <Button size="sm" variant="soft" className="shrink-0" onClick={() => onShow(sent)}>
                  {t('far.show')}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}

      {note && (
        <p role="status" className="m-0 text-2xs leading-relaxed text-text">
          {note}
        </p>
      )}
    </section>
  )
}

type Translate = ReturnType<typeof useTranslation>['t']

/** A wait in words: hours and minutes, or minutes alone under an hour. */
function duration(ms: number, t: Translate): string {
  const { hours, minutes } = hoursAndMinutes(ms)
  return hours > 0 ? t('far.hours', { hours, minutes }) : t('far.minutes', { minutes })
}

/** The clock, as often as a wait told in minutes needs it. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 20_000)
    return () => window.clearInterval(timer)
  }, [])
  return now
}
