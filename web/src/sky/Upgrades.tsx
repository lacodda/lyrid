import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogClose,
  DialogDescription,
  DialogHeader,
  DialogPopup,
  DialogTitle,
} from '@/components/ui/dialog'
import { SectionLabel } from '@/components/ui/panel'
import { buy, holdOn, type Economy, type Item, type Offer } from '@/economy'
import { count } from '@/metrics'
import { explain } from '@/refusal'

interface Props {
  economy: Economy
  onBought: (next: Economy) => void
  onClose: () => void
}

type Translate = ReturnType<typeof useTranslation>['t']

/** What an item is called. Spelt out key by key, so the locale check can read every one. */
function nameOf(item: Item, t: Translate): string {
  switch (item) {
    case 'scanner':
      return t('upgrades.scanner')
    case 'engine_1':
      return t('upgrades.engine1')
    case 'engine_2':
      return t('upgrades.engine2')
    case 'antenna':
      return t('upgrades.antenna')
    case 'probe_1':
      return t('upgrades.probe1')
    case 'probe_2':
      return t('upgrades.probe2')
    case 'hold_1':
      return t('upgrades.hold1')
    case 'hold_2':
      return t('upgrades.hold2')
    case 'era_lens':
      return t('upgrades.eraLens')
    case 'time_machine':
      return t('upgrades.timeMachine')
  }
}

/** What an item does, in a line. */
function whatOf(item: Item, t: Translate): string {
  switch (item) {
    case 'scanner':
      return t('upgrades.scannerWhat')
    case 'engine_1':
    case 'engine_2':
      return t('upgrades.engineWhat')
    case 'antenna':
      return t('upgrades.antennaWhat')
    case 'probe_1':
      return t('upgrades.probeWhat')
    case 'probe_2':
      return t('upgrades.probeMoreWhat')
    case 'hold_1':
    case 'hold_2':
      return t('upgrades.holdWhat')
    case 'era_lens':
      return t('upgrades.eraLensWhat')
    case 'time_machine':
      return t('upgrades.timeMachineWhat')
  }
}

/** A price in its own currency. */
function priceOf(offer: Pick<Offer, 'currency' | 'price'>, t: Translate, locale: string): string {
  const number = offer.price.toLocaleString(locale)
  return offer.currency === 'light' ? t('upgrades.light', { number }) : t('upgrades.research', { number })
}

/**
 * The ship's upgrades and the observer's lenses, and what there is to buy them
 * with (ADR 0035).
 *
 * Light, from listening, buys what the ship carries; research, from the
 * contracts, buys the lenses. Each row says what the item does in a line, what
 * it costs, and either the way to buy it or why it cannot be bought yet: an
 * item is bought once, the second stage of an upgrade waits for the first, and
 * a price higher than the balance says how far off it is.
 */
export function Upgrades({ economy, onBought, onClose }: Props) {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? 'en'
  const [buying, setBuying] = useState<Item | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const upgrades = economy.items.filter(offer => offer.currency === 'light')
  const lenses = economy.items.filter(offer => offer.currency === 'research')

  const purchase = (item: Item) => {
    setBuying(item)
    setFailure(null)
    buy(item).then(
      next => {
        count('item_bought')
        setBuying(null)
        onBought(next)
      },
      (refused: unknown) => {
        setBuying(null)
        setFailure(explain(refused, 'upgrades.failed'))
      }
    )
  }

  const row = (offer: Offer) => {
    const hold = holdOn(economy, offer)
    let reason: string | null = null
    if (hold === 'needs_earlier' && offer.requires) reason = t('upgrades.needs', { name: nameOf(offer.requires, t) })
    else if (hold === 'short') reason = t('upgrades.short', { price: priceOf({ currency: offer.currency, price: offer.price - economy[offer.currency].balance }, t, locale) })
    return (
      <li key={offer.item} className="flex items-start justify-between gap-3 border-t border-line py-2 first:border-t-0">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="text-sm text-text">{nameOf(offer.item, t)}</span>
          <span className="text-xs leading-relaxed text-dim">{whatOf(offer.item, t)}</span>
          {reason && <span className="text-2xs text-faint">{reason}</span>}
        </div>
        {offer.owned ? (
          <Badge variant="soft" className="shrink-0">
            {t('upgrades.owned')}
          </Badge>
        ) : (
          <Button
            size="sm"
            variant={hold === null ? 'primary' : 'soft'}
            className="shrink-0"
            disabled={hold !== null || buying !== null}
            disabledReason={reason ?? t('upgrades.buying')}
            onClick={() => purchase(offer.item)}
            aria-label={t('upgrades.buyLabel', { name: nameOf(offer.item, t), price: priceOf(offer, t, locale) })}
          >
            {buying === offer.item ? t('upgrades.buying') : priceOf(offer, t, locale)}
          </Button>
        )}
      </li>
    )
  }

  return (
    <Dialog
      open
      onOpenChange={open => {
        if (!open) onClose()
      }}
    >
      <DialogPopup size="md">
        <DialogHeader>
          <DialogTitle>{t('upgrades.title')}</DialogTitle>
          <DialogDescription>{t('upgrades.lede')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-3">
          <dl className="m-0 grid grid-cols-2 gap-2">
            <div className="flex flex-col">
              <dt className="text-2xs uppercase tracking-wide text-dim">{t('upgrades.lightHeading')}</dt>
              <dd className="m-0 font-mono text-lg text-light">{economy.light.balance.toLocaleString(locale)}</dd>
              <dd className="m-0 text-2xs text-dim">{t('upgrades.lightFrom')}</dd>
            </div>
            <div className="flex flex-col">
              <dt className="text-2xs uppercase tracking-wide text-dim">{t('upgrades.researchHeading')}</dt>
              <dd className="m-0 font-mono text-lg text-accent">{economy.research.balance.toLocaleString(locale)}</dd>
              <dd className="m-0 text-2xs text-dim">{t('upgrades.researchFrom')}</dd>
            </div>
          </dl>

          <SectionLabel>{t('upgrades.ship')}</SectionLabel>
          <ul className="m-0 flex list-none flex-col p-0">{upgrades.map(row)}</ul>

          <SectionLabel>{t('upgrades.lenses')}</SectionLabel>
          <ul className="m-0 flex list-none flex-col p-0">{lenses.map(row)}</ul>

          {failure && (
            <p role="alert" className="m-0 text-xs text-bad">
              {failure}
            </p>
          )}
        </DialogBody>
        <DialogActions>
          <DialogClose render={<Button size="sm">{t('upgrades.close')}</Button>} />
        </DialogActions>
      </DialogPopup>
    </Dialog>
  )
}
