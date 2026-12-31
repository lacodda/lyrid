import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from 'dowel-ui'

import { Button } from '@/components/ui/button'
import {
  ConfirmDialog,
  ConfirmDialogActions,
  ConfirmDialogClose,
  ConfirmDialogDescription,
  ConfirmDialogHeader,
  ConfirmDialogPopup,
  ConfirmDialogTitle,
} from '@/components/ui/confirm-dialog'
import { panelVariants, SectionLabel } from '@/components/ui/panel'
import { probesOut, type Probes } from '@/far'
import { affords, type Ship } from '@/ship'

interface Props {
  ship: Ship
  /** A flight is on its way to the server: nothing more can be asked until it lands. */
  busy: boolean
  /** What the last flight came to, or why it was not made, in a line. */
  note: string | null
  /** Shows the ship on the sky, and the card of the star it stands at. */
  onToShip: (() => void) | null
  /** Shows the next of its routes, and that star's card. */
  onNextRoute: (() => void) | null
  onJump: () => void
  /** The light there is to spend, once the economy has answered. */
  light: number | null
  /** Opens the ship's upgrades. */
  onUpgrades: (() => void) | null
  /** The probe bay, once it has answered; said only when there is one. */
  probes: Probes | null
  /** Raises the telescope or puts it away; `null` until it has answered. */
  onTelescope: (() => void) | null
  /** Whether the telescope is raised. */
  raised: boolean
  className?: string
}

/**
 * The ship: where it stands, the fuel in the tank, and the ways on -- the next
 * of its routes, or a blind jump.
 *
 * Beside the compass and the player on a wide window, where the card above it
 * is the piece that yields; in the menu sheet on a narrow one. Kept to a few
 * lines for that reason: the name of the star it stands at is the way to it,
 * and how fuel is earned is said only while the tank is not full.
 *
 * What the ship carries is bought with light, which the panel shows beside the
 * way to the upgrades: the drive's reach is the engine's, and the light is
 * what listening gathered and nothing has spent yet (ADR 0035).
 *
 * The telescope and the probes are raised from here and stand on their own
 * (`FarPanel`): the panel says only how far the probe out has read.
 *
 * A hop is made from the card of the star it goes to, because that is where a
 * person decides whether a star is worth the fuel; the panel shows the way to
 * those cards. A blind jump has no card to be made from, so it is made here,
 * and asked about first: it costs a third of the tank and may come to nothing.
 */
export function ShipPanel({ ship, busy, note, onToShip, onNextRoute, onJump, light, onUpgrades, probes, onTelescope, raised, className }: Props) {
  const { t, i18n } = useTranslation()
  const [asking, setAsking] = useState(false)
  const out = probes ? probesOut(probes)[0] : undefined
  const where = ship.star.name ? t('ship.at', { name: ship.star.name }) : t('ship.atUnknown')

  return (
    <section className={cn(panelVariants({ variant: 'glass' }), 'flex w-64 shrink-0 flex-col gap-1.5 p-2', className)} aria-labelledby="ship-heading">
      <div className="flex items-baseline justify-between gap-2">
        <SectionLabel id="ship-heading" className="text-dim">
          {t('ship.heading')}
        </SectionLabel>
        <span className="font-mono text-2xs text-dim" aria-hidden="true">
          {t('ship.fuelValue', { fuel: ship.fuel, tank: ship.tank })}
        </span>
      </div>

      {onToShip ? (
        <button
          type="button"
          className="flex min-w-0 cursor-pointer items-center gap-1.5 rounded-sm text-left text-xs text-text hover:text-accent focus-visible:text-accent focus-visible:outline-none"
          onClick={onToShip}
          title={t('ship.toShip')}
        >
          <span aria-hidden="true" className="size-2 shrink-0 rotate-45 border border-[#99f0d6]" />
          <span className="truncate">{where}</span>
        </button>
      ) : (
        <p className="m-0 flex min-w-0 items-center gap-1.5 text-xs text-text">
          <span aria-hidden="true" className="size-2 shrink-0 rotate-45 border border-[#99f0d6]" />
          <span className="truncate">{where}</span>
        </p>
      )}

      <div className="flex gap-px" role="img" aria-label={t('ship.fuelLabel', { fuel: ship.fuel, tank: ship.tank })}>
        {Array.from({ length: ship.tank }, (_, index) => (
          <span key={index} className={cn('h-1.5 flex-1 rounded-[1px]', index < ship.fuel ? 'bg-[#99f0d6]' : 'bg-line')} />
        ))}
      </div>
      {ship.fuel < ship.tank && <p className="m-0 text-2xs text-dim">{t('ship.refuel')}</p>}
      <p className="m-0 flex flex-wrap gap-x-2 text-2xs text-dim">
        {light !== null && <span className="text-light">{t('ship.light', { number: light.toLocaleString(i18n.resolvedLanguage ?? 'en') })}</span>}
        <span>{t('ship.reach', { count: ship.reach })}</span>
        {probes && probes.bays > 0 && <span>{out ? t('ship.probeOut', { read: out.read, reads: out.reads }) : t('ship.probeReady')}</span>}
      </p>
      {ship.routes.length === 0 && <p className="m-0 text-2xs leading-relaxed text-dim">{t('ship.noRoutes')}</p>}

      <div className="flex flex-wrap gap-1.5">
        {onNextRoute && (
          <Button size="sm" variant="primary" disabled={busy} onClick={onNextRoute}>
            {t('ship.nextRoute')}
          </Button>
        )}
        {onUpgrades && (
          <Button size="sm" onClick={onUpgrades}>
            {t('ship.upgrades')}
          </Button>
        )}
        {onTelescope && (
          <Button size="sm" variant={raised ? 'soft' : 'ghost'} aria-pressed={raised} onClick={onTelescope}>
            {t('ship.telescope')}
          </Button>
        )}
        <Button
          size="sm"
          disabled={busy || !affords(ship, 'blind')}
          disabledReason={busy ? t('ship.flying') : t('ship.short')}
          onClick={() => setAsking(true)}
        >
          {busy ? t('ship.flying') : t('ship.jump', { cost: ship.costs.blind })}
        </Button>
      </div>

      {note && (
        <p role="status" className="m-0 text-2xs leading-relaxed text-text">
          {note}
        </p>
      )}

      <ConfirmDialog open={asking} onOpenChange={setAsking}>
        <ConfirmDialogPopup size="sm">
          <ConfirmDialogHeader>
            <ConfirmDialogTitle>{t('ship.jumpTitle')}</ConfirmDialogTitle>
            <ConfirmDialogDescription>{t('ship.jumpBody', { cost: ship.costs.blind })}</ConfirmDialogDescription>
          </ConfirmDialogHeader>
          <ConfirmDialogActions>
            <ConfirmDialogClose render={<Button>{t('ship.jumpCancel')}</Button>} />
            <Button
              variant="primary"
              onClick={() => {
                setAsking(false)
                onJump()
              }}
            >
              {t('ship.jumpAction')}
            </Button>
          </ConfirmDialogActions>
        </ConfirmDialogPopup>
      </ConfirmDialog>
    </section>
  )
}
