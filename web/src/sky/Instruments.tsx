import { useTranslation } from 'react-i18next'
import { cn } from 'dowel-ui'

import { panelVariants, SectionLabel } from '@/components/ui/panel'
import { Button } from '@/components/ui/button'
import { Slider } from '@/components/ui/slider'
import { Switch } from '@/components/ui/switch'
import { count } from '@/metrics'
import { ERAS, ERA_COLOURS, UNDATED, css, timeRange } from './decades'
import type { Instruments as Settings } from './renderer'

interface Props {
  value: Settings
  onChange: (next: Settings) => void
  /**
   * The instruments the exploration mode has not bought yet, each with its
   * price in research when the economy has said it. Absent, everything is
   * open: a visitor and the creative mode have every lens from the start.
   */
  locked?: { lens: number | null | false; timeMachine: number | null | false }
  /** Opens the upgrades, where a locked instrument is bought. */
  onUnlock?: () => void
  className?: string
}

/**
 * A lens not bought yet: what it is, and a button that says what it costs and
 * leads to where it is bought. One line, the height of the switch it stands in
 * for, so a locked panel is no taller than an open one.
 */
function Locked({ label, price, onUnlock }: { label: string; price: number | null; onUnlock?: () => void }) {
  const { t, i18n } = useTranslation()
  const cost = price === null ? t('instruments.locked') : t('instruments.lockedPrice', { number: price.toLocaleString(i18n.resolvedLanguage ?? 'en') })
  return (
    <div className="flex items-center justify-between gap-2 text-xs">
      <span className="min-w-0 truncate text-dim">{label}</span>
      <Button
        size="sm"
        variant="soft"
        className="shrink-0"
        disabled={!onUnlock}
        disabledReason={t('instruments.lockedWhy')}
        onClick={onUnlock}
        aria-label={t('instruments.unlockLabel', { name: label, cost })}
      >
        {cost}
      </Button>
    </div>
  )
}

/**
 * The observer's instruments: the era lens and the time machine.
 *
 * In the exploration mode each is bought with research, from the contracts
 * (ADR 0035); until then it says what it costs and where it is bought.
 *
 * Both change how the whole field is drawn and nothing else — no request, no
 * new tiles — so they are switches that act at once rather than a form with a
 * button. The time machine opens on the present, which draws the sky as it
 * always was; moving the slider back is what makes stars go out.
 */
export function Instruments({ value, onChange, locked, onUnlock, className }: Props) {
  const { t } = useTranslation()
  const range = timeRange()
  const travelling = value.until !== null

  return (
    <section className={cn(panelVariants({ variant: 'glass' }), 'flex w-64 flex-col gap-2 p-3', className)} aria-labelledby="instruments-heading">
      <SectionLabel id="instruments-heading" className="text-dim">
        {t('instruments.heading')}
      </SectionLabel>

      {locked && locked.lens !== false ? (
        <Locked label={t('instruments.lens')} price={locked.lens} onUnlock={onUnlock} />
      ) : (
        <Switch
          checked={value.lens}
          onCheckedChange={lens => {
            if (lens) count('lens_used')
            onChange({ ...value, lens })
          }}
        >
          {t('instruments.lens')}
        </Switch>
      )}
      {value.lens && <Legend />}

      {locked && locked.timeMachine !== false ? (
        <Locked label={t('instruments.timeMachine')} price={locked.timeMachine} onUnlock={onUnlock} />
      ) : (
      <Switch
        checked={travelling}
        onCheckedChange={on => {
          // Opens on the present: the sky as it already is, so turning the
          // machine on changes nothing until the slider is moved.
          onChange({ ...value, until: on ? range.max : null })
        }}
      >
        {t('instruments.timeMachine')}
      </Switch>
      )}
      {travelling && (
        <div className="flex flex-col gap-1">
          <div className="flex items-baseline justify-between text-xs">
            <span className="text-dim">{t('instruments.skyIn')}</span>
            {/* Announced as it changes, so a reader moving the thumb by
                keyboard hears the year the sky is showing. */}
            <span className="font-mono text-sm text-text" aria-live="polite">
              {value.until}
            </span>
          </div>
          <Slider
            value={value.until ?? range.max}
            min={range.min}
            max={range.max}
            step={1}
            aria-label={t('instruments.year')}
            onValueChange={year => {
              if (typeof year !== 'number') return
              onChange({ ...value, until: year })
            }}
            onValueCommitted={year => {
              if (typeof year === 'number' && year < range.max) count('time_travelled')
            }}
          />
          <p className="m-0 text-2xs text-dim">{t('instruments.timeHint')}</p>
        </div>
      )}
    </section>
  )
}

/**
 * What each colour under the lens means.
 *
 * The swatches are drawn from the same list the shader is given, so a legend
 * that disagreed with the sky would need someone to edit two lists — there is
 * only one. Each era is named in words beside its colour: the colour carries
 * identity on the sky, and the words carry it here, for anyone who cannot tell
 * two of the colours apart.
 */
function Legend() {
  const { t } = useTranslation()
  const names = ERAS.map((start, index) => {
    if (index === 0) return t('instruments.before', { year: ERAS[1] })
    if (index === ERAS.length - 1) return t('instruments.since', { year: start })
    return t('instruments.decade', { year: start })
  })
  return (
    <ul className="m-0 grid list-none grid-cols-2 gap-x-3 gap-y-0.5 p-0 text-2xs text-dim" aria-label={t('instruments.legend')}>
      {ERA_COLOURS.map((colour, index) => (
        <li key={ERAS[index]} className="flex items-center gap-1.5">
          <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full" style={{ background: css(colour) }} />
          {names[index]}
        </li>
      ))}
      <li className="flex items-center gap-1.5">
        <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full" style={{ background: css(UNDATED) }} />
        {t('instruments.undated')}
      </li>
    </ul>
  )
}
