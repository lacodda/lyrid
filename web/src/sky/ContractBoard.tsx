import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from 'dowel-ui'

import { Button } from '@/components/ui/button'
import { panelVariants, SectionLabel } from '@/components/ui/panel'
import { until, type Contract } from '@/expedition'
import type { Echo } from './fog'
import type { Dossier } from './location'
import type { Place } from './renderer'

interface Props {
  /** The contracts to show, in the order the server lists them: the expedition's first, then today's board. */
  contracts: Contract[]
  /**
   * The echoes of a star in this person's sky: the stars that fulfil a
   * contract about its neighbourhood. Named nowhere here -- an echo keeps its
   * name until it is reached, as everywhere else in the fog.
   */
  echoesOf: (starId: number | null) => Echo[]
  /** Flies to a star and opens its card. */
  onGo: (star: Place) => void
  /** Opens the dossier of a station a contract is about. */
  onDossier: (dossier: Dossier) => void
  /** Puts a fulfilled contract away. */
  onClose: (id: number) => void
  className?: string
}

/**
 * The contracts in hand, in the corner stack: the expedition's first while it
 * is to do, and the day's board (ADR 0035).
 *
 * One contract is open at a time -- what it asks, how far it has come and the
 * way forward -- and the rest are one line each, so three contracts do not
 * push the sky off a laptop's screen. Progress is pips rather than a
 * percentage: three is a number a person counts, not a ratio. What a contract
 * pays is said beside it, and a contract of the day says when it runs out, in
 * the reader's own time.
 */
export function ContractBoard({ contracts, echoesOf, onGo, onDossier, onClose, className }: Props) {
  const { t } = useTranslation()
  const [chosen, setChosen] = useState<number | null>(null)
  const firstOpen = contracts.find(contract => contract.done_at === null) ?? contracts[0]
  const open = contracts.find(contract => contract.id === chosen) ?? firstOpen
  if (!open) return null

  return (
    <section className={cn(panelVariants({ variant: 'glass' }), 'flex w-56 shrink-0 flex-col gap-1.5 p-2', className)} aria-labelledby="contracts-heading">
      <SectionLabel id="contracts-heading" className="text-dim">
        {t('contracts.heading')}
      </SectionLabel>
      <ul className="m-0 flex list-none flex-col gap-1 p-0">
        {contracts.map(contract =>
          contract.id === open.id ? (
            <li key={contract.id}>
              <Opened contract={contract} echoes={echoesOf(contract.star.id)} onGo={onGo} onDossier={onDossier} onClose={onClose} />
            </li>
          ) : (
            <li key={contract.id}>
              <button
                type="button"
                className="flex w-full cursor-pointer items-center gap-1.5 rounded-sm text-left text-xs text-dim hover:text-text focus-visible:text-text focus-visible:outline-none"
                onClick={() => setChosen(contract.id)}
                aria-label={t('contracts.show', { title: title(contract, t) })}
              >
                <Pips goal={contract.goal} progress={contract.progress} />
                <span className="min-w-0 flex-1 truncate">{title(contract, t)}</span>
                {contract.done_at !== null && <span aria-hidden="true">✓</span>}
              </button>
            </li>
          )
        )}
      </ul>
    </section>
  )
}

type Translate = ReturnType<typeof useTranslation>['t']

/** The name of the star a contract is about, or how to say it when the sky does not hold it. */
function starName(contract: Contract, t: Translate): string {
  return contract.star.name ?? (contract.kind === 'home_sector' ? t('expedition.homeUnknown') : t('contracts.starUnknown'))
}

function stationName(contract: Contract, t: Translate): string {
  return contract.station?.name ?? t('contracts.stationUnknown')
}

/** What a contract is called on its line. */
function title(contract: Contract, t: Translate): string {
  const done = contract.done_at !== null
  switch (contract.kind) {
    case 'home_sector':
      return done ? t('expedition.doneTitle') : t('expedition.homeTitle')
    case 'sector':
      return done ? t('contracts.sectorDone', { name: starName(contract, t) }) : t('contracts.sectorTitle', { name: starName(contract, t) })
    case 'station':
      return done ? t('contracts.stationDone', { name: stationName(contract, t) }) : t('contracts.stationTitle', { name: stationName(contract, t) })
  }
}

/** What a contract asks, or what it came to. */
function body(contract: Contract, t: Translate): string {
  const count = contract.goal
  const done = contract.done_at !== null
  switch (contract.kind) {
    case 'home_sector':
      return done ? t('expedition.doneBody', { count, name: starName(contract, t) }) : t('expedition.homeBody', { count, name: starName(contract, t) })
    case 'sector':
      return done ? t('expedition.doneBody', { count, name: starName(contract, t) }) : t('contracts.sectorBody', { count, name: starName(contract, t) })
    case 'station': {
      const name = stationName(contract, t)
      if (done) return t('contracts.stationDoneBody', { count, name })
      return contract.station?.kind === 'scene' ? t('contracts.sceneBody', { count, name }) : t('contracts.labelBody', { count, name })
    }
  }
}

function Pips({ goal, progress }: { goal: number; progress: number }) {
  return (
    <span className="flex shrink-0 items-center gap-1" aria-hidden="true">
      {Array.from({ length: goal }, (_, index) => (
        <span key={index} className={cn('size-2 rounded-full border border-accent', index < progress ? 'bg-accent' : 'bg-transparent')} />
      ))}
    </span>
  )
}

function Opened({
  contract,
  echoes,
  onGo,
  onDossier,
  onClose,
}: {
  contract: Contract
  echoes: Echo[]
  onGo: (star: Place) => void
  onDossier: (dossier: Dossier) => void
  onClose: (id: number) => void
}) {
  const { t, i18n } = useTranslation()
  const { star, goal, progress, station } = contract
  const done = contract.done_at !== null
  const place = star.id !== null && star.x !== null && star.y !== null ? { artistId: star.id, x: star.x, y: star.y } : null
  const next = contract.kind === 'station' ? undefined : echoes[0]

  return (
    <div className="flex flex-col gap-1.5">
      <p className="m-0 font-mono text-xs font-semibold text-text">{title(contract, t)}</p>
      <p className="m-0 text-xs leading-relaxed text-text">{body(contract, t)}</p>
      {goal > 0 && (
        <div className="flex items-center gap-1.5" role="img" aria-label={t('expedition.progress', { progress, goal })}>
          <Pips goal={goal} progress={progress} />
          <span className="font-mono text-2xs text-dim">{t('expedition.progress', { progress, goal })}</span>
        </div>
      )}
      <p className="m-0 flex flex-wrap gap-x-2 text-2xs text-dim">
        {contract.reward > 0 && <span className="text-accent">{t('contracts.reward', { count: contract.reward })}</span>}
        {!done && contract.due_at && <span>{t('contracts.until', { time: until(contract.due_at, i18n.resolvedLanguage ?? 'en') })}</span>}
      </p>
      {!done && contract.kind !== 'station' && <p className="m-0 text-2xs leading-relaxed text-dim">{t('expedition.how')}</p>}
      <div className="flex flex-wrap gap-1.5">
        {!done && next && (
          <Button size="sm" variant="primary" onClick={() => onGo({ artistId: next.artistId, x: next.x, y: next.y })}>
            {t('expedition.toEcho')}
          </Button>
        )}
        {!done && station && (
          <Button
            size="sm"
            variant="primary"
            onClick={() => onDossier(station.kind === 'label' ? { kind: 'label', id: station.id } : { kind: 'scene', qid: station.id })}
          >
            {t('contracts.toDossier')}
          </Button>
        )}
        {place && (
          <Button size="sm" onClick={() => onGo(place)}>
            {contract.kind === 'home_sector' ? t('expedition.toHome') : t('contracts.toStar', { name: starName(contract, t) })}
          </Button>
        )}
        {done && (
          <Button size="sm" onClick={() => onClose(contract.id)}>
            {t('expedition.close')}
          </Button>
        )}
      </div>
    </div>
  )
}
