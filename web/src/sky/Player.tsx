import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from 'dowel-ui'

import type { Nebula, RadioSource, Station } from '@/api'
import type { Dossier } from './location'
import { Button } from '@/components/ui/button'
import { panelVariants, SectionLabel } from '@/components/ui/panel'
import { channelOf, faint, heardClock, listsOf, patience, unanswered, uploadIndex, type HeardClock, type Listening } from './listening'
import { FULL, gainOf, type Bearing, type Signal } from './signal'
import { STATE, createPlayer, loadYouTube, type YouTubePlayer } from './youtube'

interface Props {
  listening: Listening | null
  /** The radio of the place the view is looking at, if it has one. */
  here: Nebula | null
  /** A line to say under the controls: why nothing played, or what failed. */
  note: string | null
  /** Which signal is being asked for. */
  tuning: 'signal' | 'dark' | null
  onRadio: (nebula: Nebula) => void
  onSignal: () => void
  /**
   * Whether the signal of the day can be picked up: in the exploration mode,
   * once the ship carries an antenna (ADR 0035); everywhere else, always.
   */
  antenna: boolean
  /**
   * Tunes the antenna to the dark: another star out of it each time. `null`
   * where there is no dark to tune to, or no antenna yet (ADR 0036).
   */
  onDark: (() => void) | null
  /** The signal from the dark as it is heard from where the view is, until it is reached. */
  signal: Signal | null
  /** Opens the ship's upgrades, where the antenna is bought; `null` without a ship. */
  onUpgrades: (() => void) | null
  /** Steps a radio back or on. */
  onStep: (by: 1 | -1) => void
  /** The song a radio was playing has ended. */
  onEnded: () => void
  /** What was meant to play cannot be played here; `silent` are its channels that answered nothing. */
  onBroken: (silent: string[]) => void
  /**
   * Something is actually playing: from which channel, where that is known, and
   * which others of the same star answered nothing before it.
   */
  onPlaying: (channel: string | null, silent: string[]) => void
  /** A star has really sounded for long enough to count as heard. */
  onHeard: (station: Station) => void
  /** Flies to the star that is playing and opens it. */
  onGo: (station: Station) => void
  /** Opens the dossier of the station whose radio is playing. */
  onDossier: (target: Dossier) => void
  onStop: () => void
  className?: string
}

/**
 * The one player: idle, it offers the radio of where the view is, the signal of
 * the day and, with an antenna, the radio from the dark; playing, it is the video, what is playing, and the way to
 * that star on the sky.
 */
export function Player(props: Props) {
  const { t } = useTranslation()
  const { listening, here, note, tuning, onRadio, onSignal, antenna, onDark, onUpgrades, onStop, className } = props

  // The width of the column it heads on a phone: across the window under the
  // search box when it is upright (ADR 0031), down the left under the mark
  // when it is on its side (ADR 0033). The sheets stop short of it either way.
  const panel = cn(panelVariants(), 'glass flex w-[min(22rem,calc(100vw-3rem))] flex-col gap-2 p-3 compact:w-full compact:p-2', className)

  if (!listening) {
    return (
      <section className={panel} aria-labelledby="listen-heading">
        {/* Idle, it is two buttons that say what they are, and on a phone the
            heading over them would cost the sky a line for nothing: read out,
            not drawn. */}
        <SectionLabel id="listen-heading" className="text-dim compact:sr-only">
          {t('listen.heading')}
        </SectionLabel>
        <div className="flex flex-wrap gap-1.5">
          <Button
            size="sm"
            variant="soft"
            disabled={!here}
            disabledReason={t('listen.nothingHere')}
            onClick={() => {
              if (here) onRadio(here)
            }}
          >
            {here ? t('listen.radioOf', { name: here.name }) : t('listen.radio')}
          </Button>
          {antenna ? (
            <Button size="sm" disabled={tuning !== null} onClick={onSignal}>
              {tuning === 'signal' ? t('listen.tuning') : t('listen.signal')}
            </Button>
          ) : (
            // Without an antenna there is no signal to pick up; the button
            // says so and leads to where one is bought.
            <Button size="sm" disabled={!onUpgrades} disabledReason={t('listen.needsAntenna')} onClick={onUpgrades ?? undefined}>
              {t('listen.signalLocked')}
            </Button>
          )}
          {onDark && (
            <Button size="sm" disabled={tuning !== null} onClick={onDark}>
              {tuning === 'dark' ? t('listen.tuning') : t('listen.dark')}
            </Button>
          )}
        </div>
        {note && (
          <p role="status" className="m-0 text-2xs text-dim">
            {note}
          </p>
        )}
      </section>
    )
  }

  return (
    <section className={panel} aria-labelledby="listen-heading">
      <div className="flex items-center gap-2">
        <SectionLabel id="listen-heading" className="min-w-0 flex-1 truncate text-dim">
          <Heading listening={listening} onDossier={props.onDossier} />
        </SectionLabel>
        {listening.kind === 'radio' && (
          <span className="shrink-0 font-mono text-2xs text-dim">
            {t('listen.position', { at: listening.at + 1, of: listening.stations.length })}
          </span>
        )}
        <Button variant="icon" size="icon-sm" onClick={onStop} aria-label={t('listen.stop')}>
          ×
        </Button>
      </div>
      <Screen {...props} listening={listening} />
      <Footer {...props} listening={listening} />
      {note && (
        <p role="status" className="m-0 text-2xs text-dim">
          {note}
        </p>
      )}
    </section>
  )
}

type Translate = ReturnType<typeof useTranslation>['t']

/** The page behind a radio: a label and a scene have one, a nebula does not. */
function dossierOf(source: RadioSource): Dossier | null {
  if (source.kind === 'label') return { kind: 'label', id: source.id }
  if (source.kind === 'scene') return { kind: 'scene', qid: source.qid }
  return null
}

/**
 * What is on, in the player's heading. The radio of a label or a scene leads
 * back to its dossier, which closed when the radio started: YouTube's player
 * is not to be covered, and the page would have stood right over it.
 */
function Heading({ listening, onDossier }: { listening: Listening; onDossier: (target: Dossier) => void }) {
  const { t } = useTranslation()
  if (listening.kind === 'signal') return t('listen.signalHeading')
  if (listening.kind === 'dark') return t('listen.dark')
  if (listening.kind === 'channel') return t('listen.channel')
  const { source } = listening
  const words = t('listen.radioOf', { name: source.name })
  const dossier = dossierOf(source)
  if (!dossier) return words
  return (
    <button
      type="button"
      // `caption` again, because a button takes neither the case nor the
      // spacing of the heading it stands in.
      className="caption min-w-0 cursor-pointer truncate underline-offset-2 hover:text-text hover:underline"
      title={t('listen.openStation', { name: source.name })}
      onClick={() => onDossier(dossier)}
    >
      {words}
    </button>
  )
}

/** Where a signal comes from, in words. Spelt out key by key, so the locale check can read every one. */
function bearingOf(bearing: Bearing, t: Translate): string {
  switch (bearing) {
    case 'n':
      return t('listen.bearing.n')
    case 'ne':
      return t('listen.bearing.ne')
    case 'e':
      return t('listen.bearing.e')
    case 'se':
      return t('listen.bearing.se')
    case 's':
      return t('listen.bearing.s')
    case 'sw':
      return t('listen.bearing.sw')
    case 'w':
      return t('listen.bearing.w')
    case 'nw':
      return t('listen.bearing.nw')
  }
}

/** Which way an arrow pointing up is turned for each bearing, in degrees clockwise. */
const TURN: Record<Bearing, number> = { n: 0, ne: 45, e: 90, se: 135, s: 180, sw: 225, w: 270, nw: 315 }

/**
 * A signal from the dark, until it is reached: how strong it is and which way
 * to go, and nothing about whose it is.
 */
function Faint({ signal, tuning, onDark }: { signal: Signal; tuning: boolean; onDark: (() => void) | null }) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-2">
        <span className="flex h-4 shrink-0 items-end gap-0.5" role="img" aria-label={t('listen.strength', { bars: signal.bars, full: FULL })}>
          {Array.from({ length: FULL }, (_, index) => (
            <span
              key={index}
              className={cn('w-1 rounded-[1px]', index < signal.bars ? 'bg-[#bda8fa]' : 'bg-line')}
              style={{ height: `${String(((index + 1) / FULL) * 100)}%` }}
            />
          ))}
        </span>
        {/* Spoken as it changes: someone walking by the keyboard hears the
            signal turn and knows to turn with it. */}
        <span className="flex min-w-0 flex-1 items-center gap-1.5 text-xs text-text" aria-live="polite">
          <svg viewBox="0 0 12 12" className="size-3 shrink-0" style={{ rotate: `${String(TURN[signal.bearing])}deg` }} aria-hidden="true">
            <path d="M6 1 L10 7 H7 V11 H5 V7 H2 Z" fill="#bda8fa" />
          </svg>
          {bearingOf(signal.bearing, t)}
        </span>
        {onDark && (
          <Button variant="icon" size="icon-sm" disabled={tuning} onClick={onDark} aria-label={t('listen.another')}>
            ⏭
          </Button>
        )}
      </div>
      <p className="m-0 text-2xs leading-relaxed text-dim">{t('listen.walk')}</p>
    </div>
  )
}

/** What is playing, and the way to it on the sky. */
function Footer({ listening, note, signal, tuning, onStep, onGo, onDark }: Props & { listening: Listening }) {
  const { t } = useTranslation()
  const station = listening.kind === 'channel' ? listening.station : listening.stations[listening.at]
  if (!station) return null

  // The signal keeps its name until the listener has reached it: hearing it
  // first and finding out who it is by going there is the whole mechanic.
  if (listening.kind === 'signal' && !listening.found) {
    return (
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-dim">{t('listen.somewhere')}</span>
        <Button size="sm" variant="primary" onClick={() => onGo(station)}>
          {t('listen.goToSignal')}
        </Button>
      </div>
    )
  }

  if (faint(listening)) return signal && <Faint signal={signal} tuning={tuning !== null} onDark={onDark} />

  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        className="min-w-0 flex-1 cursor-pointer truncate text-left text-sm text-accent underline-offset-2 hover:underline"
        onClick={() => onGo(station)}
      >
        {station.name}
      </button>
      {listening.kind === 'radio' && (
        <>
          <Button variant="icon" size="icon-sm" disabled={listening.at === 0} onClick={() => onStep(-1)} aria-label={t('listen.previous')}>
            ⏮
          </Button>
          <Button variant="icon" size="icon-sm" onClick={() => onStep(1)} aria-label={t('listen.next')}>
            ⏭
          </Button>
        </>
      )}
      {listening.kind === 'dark' && onDark && (
        <Button variant="icon" size="icon-sm" disabled={tuning !== null} onClick={onDark} aria-label={t('listen.another')}>
          ⏭
        </Button>
      )}
      {/* Said until there is something newer to say: that the star is lit. */}
      {listening.kind === 'dark' && !note && <p className="m-0 w-full text-2xs text-dim">{t('listen.reached')}</p>}
    </div>
  )
}

/**
 * How long the player itself may take to load before that is said.
 *
 * Its own limit, and a long one, because until the player is ready its silence
 * is about the network and not about the channel. The two used to share six
 * seconds, and on a slow line -- players seen ready after 3 to 17 s -- the
 * radio passed over channel after channel that would have played. Nothing is
 * skipped here: a player that is ready late still plays.
 */
const LOADING_MS = 30_000

/**
 * The video: a YouTube player of its own for each star.
 *
 * A new player per station rather than one player handed station after
 * station, and that is measured, not taste: once a player has loaded one
 * channel's uploads, asking it for another channel's is silently ignored --
 * it re-cues the list it already has, and a second request gets no answer at
 * all. The radio built on one player played its first star and then skipped
 * every one after it. A fresh player costs about a second between songs.
 *
 * A radio plays one upload per star: the channel's uploads are cued, one of
 * the latest few is chosen, and when it ends the radio moves on. A channel or
 * a signal plays the uploads through, as the card's player always did. Either
 * way a star's lists are asked for in turn until one answers -- each channel's
 * uploads without their Shorts, then whole (see `listsOf`) -- which a player
 * that has loaded nothing yet does take.
 *
 * A signal from the dark starts faint and grows as the listener comes nearer:
 * the player's own volume, turned down to a share of what the listener had it
 * at. Until it is reached its seconds do not count as listening either, or the
 * star would light up on the sky and give away where it is (ADR 0036).
 */
function Screen({ listening, signal, onEnded, onBroken, onPlaying, onHeard }: Props & { listening: Listening }) {
  const { t } = useTranslation()
  const station = listening.kind === 'channel' ? listening.station : listening.stations[listening.at]
  const single = listening.kind === 'radio'
  const seed = listening.kind === 'radio' ? listening.seed : 0

  const distant = faint(listening)
  const gain = distant ? gainOf(signal?.bars ?? 1) : 1

  const host = useRef<HTMLDivElement>(null)
  const [failed, setFailed] = useState(false)

  // The player's callbacks are registered when it is made and read these, so
  // a new callback from the parent does not cost a new player.
  const handlers = useRef({ onEnded, onBroken, onPlaying, onHeard })
  useEffect(() => {
    handlers.current = { onEnded, onBroken, onPlaying, onHeard }
  }, [onEnded, onBroken, onPlaying, onHeard])

  // The player as it is now, for the signal to turn up while it plays.
  // `own` is the volume the listener had it at, read once: after that the
  // player answers with what it was last turned to here.
  const sound = useRef<{ player: YouTubePlayer | null; clock: HeardClock | null; playing: boolean; own: number | null; gain: number; counts: boolean }>({
    player: null,
    clock: null,
    playing: false,
    own: null,
    gain: 1,
    counts: true,
  })
  useEffect(() => {
    const now = sound.current
    const turned = now.gain !== gain
    now.gain = gain
    now.counts = !distant
    if (turned && now.player && now.own !== null) now.player.setVolume(Math.round(now.own * gain))
    if (now.counts && now.playing) now.clock?.playing()
  }, [gain, distant])

  useEffect(() => {
    if (!station) return
    const now = sound.current
    const mount = document.createElement('div')
    host.current?.append(mount)
    let cancelled = false
    let made: YouTubePlayer | null = null
    // Cueing: the uploads are being listed so one can be chosen. Playing: a
    // video has been asked for, and its end is the radio's cue to move on.
    let phase: 'cueing' | 'playing' = single ? 'cueing' : 'playing'
    let watchdog: number | undefined
    const lists = listsOf(station.channels)
    let waits = patience(0, lists.length)
    // How many of the lists have been asked for, and how many of those were
    // waited out; and the channels anything at all came from.
    let asked = 0
    let waited = 0
    const answered = new Set<string>()
    let sounding: string | null = null
    const silent = () => unanswered(station.channels, waited, answered)
    // Any word from the player lifts the watch; silence past the last list is
    // a star that will not play here -- a radio moves on, a channel says so.
    const askNext = (player: YouTubePlayer) => {
      window.clearTimeout(watchdog)
      const list = lists[asked]
      if (list === undefined) {
        handlers.current.onBroken(silent())
        return
      }
      watchdog = window.setTimeout(() => {
        waited = asked
        askNext(player)
      }, waits[asked])
      asked += 1
      if (single) player.cuePlaylist({ list, listType: 'playlist' })
      else player.loadPlaylist({ list, listType: 'playlist', index: 0 })
    }
    const heard = heardClock(() => handlers.current.onHeard(station))
    now.clock = heard

    loadYouTube().then(
      api => {
        if (cancelled) return
        const began = performance.now()
        watchdog = window.setTimeout(() => setFailed(true), LOADING_MS)
        made = createPlayer(api, mount, {
          onReady: event => {
            window.clearTimeout(watchdog)
            setFailed(false)
            now.player = event.target
            if (now.gain < 1) {
              now.own ??= event.target.getVolume()
              event.target.setVolume(Math.round(now.own * now.gain))
            }
            waits = patience(performance.now() - began, lists.length)
            askNext(event.target)
          },
          onStateChange: event => {
            window.clearTimeout(watchdog)
            if (sounding === null) {
              // Whichever list came, which need not be the last one asked for.
              const list = event.target.getPlaylistId?.()
              if (list) {
                sounding = channelOf(list)
                answered.add(sounding)
              }
            }
            now.playing = event.data === STATE.playing
            if (now.playing && now.counts) heard.playing()
            else heard.paused()
            if (event.data === STATE.cued && phase === 'cueing') {
              const uploads = event.target.getPlaylist() ?? []
              const video = uploads[uploadIndex(seed, station.id, uploads.length)]
              if (!video) {
                // A channel of nothing but Shorts has an empty list of
                // the rest, and still has something to play.
                sounding = null
                askNext(event.target)
                return
              }
              phase = 'playing'
              event.target.loadVideoById(video)
            } else if (event.data === STATE.playing) {
              // Not knowing which channel this is, no other is called silent.
              handlers.current.onPlaying(sounding, sounding === null ? [] : silent())
            } else if (event.data === STATE.ended && phase === 'playing' && single) {
              handlers.current.onEnded()
            }
          },
          // 2, 5, 100, 101, 150: a bad id, a player fault, a removed video, or
          // one its owner will not have embedded. All mean the same thing to
          // a listener -- this one will not play here.
          onError: () => {
            window.clearTimeout(watchdog)
            handlers.current.onBroken(sounding === null ? [] : silent())
          },
        })
      },
      () => {
        if (!cancelled) setFailed(true)
      }
    )
    return () => {
      cancelled = true
      window.clearTimeout(watchdog)
      heard.stop()
      now.clock = null
      now.player = null
      now.playing = false
      made?.destroy()
      mount.remove()
    }
  }, [station, single, seed])

  return (
    // 200px tall at the least: YouTube's embedded player must be given a
    // viewport of at least 200 by 200, and a 16:9 box at this width is less.
    <div ref={host} className="relative h-50 w-full overflow-hidden rounded-md bg-black ring-1 ring-line [&_iframe]:size-full">
      {failed && <p className="absolute inset-0 m-0 grid place-items-center p-4 text-center text-xs text-dim">{t('listen.noPlayer')}</p>}
    </div>
  )
}
