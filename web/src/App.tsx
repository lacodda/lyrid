import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from 'dowel-ui'

import { Sky, type Overview, type Reticle, type ShipOnSky, type SkyState, type View } from '@/sky/Sky'
import { NearbyStars } from '@/sky/NearbyStars'
import { Instruments } from '@/sky/Instruments'
import { Compass } from '@/sky/Compass'
import type { Side } from '@/sky/Compare'
import { RoutePanel } from '@/sky/RoutePanel'
import { GatheringPanel } from '@/sky/GatheringPanel'
import { addStop, removeStop } from '@/sky/route'
import { fetchLabels, type Label } from '@/sky/labels'
import { EMPTY_SKY, buildFog, chartLabels, chartedAt, seenAt, type FarSight, type PersonalSky } from '@/sky/fog'
import { bringOpenings, fetchPersonalSky, forget, openStar, remember as rememberStar, remembered as rememberedStars, type How } from '@/sky/openings'
import { ModeChoice } from '@/ModeChoice'
import { HomePortChoice } from '@/HomePortChoice'
import { ContractBoard } from '@/sky/ContractBoard'
import { ShipPanel } from '@/sky/ShipPanel'
import { FarPanel } from '@/sky/FarPanel'
import { useFar } from '@/useFar'
import { fetchDarkSignal, namesIn, type Probe } from '@/far'
import { fetchShip, hop, jumpBlind, nextRoute, shipPlace, type Route as ShipRoute, type Ship } from '@/ship'
import {
  NO_EXPEDITION,
  asksForHome,
  contractsToShow,
  echoesOf,
  fetchExpedition,
  newlyFulfilled,
  type Expedition as ExpeditionState,
} from '@/expedition'
import { fetchEconomy, openInstruments, type Economy, type Item } from '@/economy'
import { LanguagePicker } from '@/LanguagePicker'
import { Button } from '@/components/ui/button'
import { panelVariants } from '@/components/ui/panel'
import { ScrollArea } from '@/components/ui/scroll-area'
import { StarCard } from '@/sky/StarCard'
import { Search } from '@/sky/Search'
import { readLocation, readPage, writeLocation, type Dossier as DossierTarget, type Page } from '@/sky/location'
import { fitView, freeFrame, WHOLE, type Frame, type Member, type Placed } from '@/sky/roster'
import { HaloPicker, HALO_COLOURS, HALO_DEFAULT } from '@/sky/HaloPicker'
import { HALO_SHAPES, type HaloShape, type Instruments as InstrumentSettings } from '@/sky/renderer'
import { Player } from '@/sky/Player'
import { Sheet } from '@/sky/Sheet'
import { aimInto, clearMiddle, FAR_ASIDE, freeRoom, pointedAt, sheetPlace, useLayout, type Room } from '@/sky/layout'
import { anotherSignal, faint, follows, givesUp, localDay, newSeed, refill, sounding, stepRadio, worthTrying, type Listening } from '@/sky/listening'
import { signalFrom } from '@/sky/signal'
import { useRegion } from '@/sky/region'
import { forgetSilent, foundSilent, rememberSilent, reportSilent, silentChannels } from '@/sky/silence'
import { fetchArtist, fetchRadio, fetchSignal, fetchStars, type Hit, type RadioSource, type Station } from '@/api'
import { AccountPanel } from '@/AccountPanel'
import { ListeningPanel } from '@/ListeningPanel'
import { fetchHeardStars, fetchListening, type Listening as Scrobbles, type PlacedStar, type Youth } from '@/scrobbling'
import { fetchMe, saveProfile, worthSaving, type Me } from '@/account'
import { Charter } from '@/Charter'
import { Embed } from '@/Embed'
import { ConfirmPage, ResetPage, StopLetterPage } from '@/LetterPage'
import { YourSky } from '@/YourSky'
import { SkyChanges } from '@/SkyChanges'
import { AdminPage } from '@/AdminPage'
import { fetchChanges, type SkyChanges as Changes } from '@/changes'
import { count } from '@/metrics'
import { retrying } from '@/retry'
import { explain } from '@/refusal'
import { useLanguage } from '@/lib/language'
import type { Place, Star } from '@/sky/renderer'

// The spectrograph and the dossiers are opened on purpose and rarely, so they
// are fetched when they are, rather than weighing on every visit's first load.
const Compare = lazy(() => import('@/sky/Compare').then(module => ({ default: module.Compare })))
const Dossier = lazy(() => import('@/sky/Dossier').then(module => ({ default: module.Dossier })))
const Upgrades = lazy(() => import('@/sky/Upgrades').then(module => ({ default: module.Upgrades })))

/**
 * The sky fills the window; everything else floats over it.
 *
 * The map is the product, not a panel inside a page — so the shell is
 * deliberately thin: a mark, a search box, a card when a star is picked, and
 * a line of numbers for whoever wants to know what they are looking at.
 *
 * The address bar is part of that state: `/star/54` says which card is open
 * and `#x,y,scale` says where the camera is, so any view can be sent to
 * someone else. See `location.ts` for why the two live in different halves of
 * the URL.
 *
 * On a phone the same pieces are arranged another way -- the card and the left
 * column become sheets, from the bottom edge with the player under the search
 * box when the phone is upright, from the right edge with the player on the
 * left when it is on its side -- and `layout.ts` says why (ADR 0031, 0033).
 *
 * An account adds memory to all of that and takes nothing away: a visitor who
 * never signs in gets the same sky, with their marker remembered per browser
 * as it always was. That is the whole of the public preview — there is no
 * anonymous mode to build, because nothing here was ever behind the account.
 *
 * Four addresses are not the map: `/charter`, and the three a link in a
 * letter lands on. They render instead of the sky rather than over it, so a person
 * arriving from their mail client is not made to wait for a WebGL canvas they
 * did not come for.
 */
export function App() {
  const { t } = useTranslation()
  // The language the numbers are formatted in, which is the resolved locale and
  // not the stored choice: `system` is a choice, not a language a formatter
  // understands.
  const { resolved } = useLanguage()
  const [state, setState] = useState<SkyState | null>(null)
  // The sky could not be shown at all: no state will ever come, and what does
  // not need one has to stand without it.
  const [skyless, setSkyless] = useState(false)
  const onSkyFailed = useCallback(() => setSkyless(true), [])
  const [picked, setPicked] = useState<Place | null>(null)
  const [target, setTarget] = useState<View | null>(null)
  const [me, setMe] = useState<Me | null>(null)

  // ---------------------------------------------------------------- layout
  // Which arrangement this is, and whether the menu sheet is up. `compact` is
  // either phone arrangement: the card and the tools live in sheets there.
  const layout = useLayout()
  const narrow = layout === 'narrow'
  const short = layout === 'short'
  const compact = layout !== 'wide'
  const [tools, setTools] = useState(false)
  // The window and the column of pieces under the search box, in CSS pixels:
  // what a sheet's place and the free part of the sky are worked out from.
  // Measured rather than known, because the player there is two heights and a
  // route panel can join it.
  const [measured, setMeasured] = useState<Room>({ width: 0, height: 0, column: { top: 0, right: 0, bottom: 0 } })
  // Whether the telescope is raised (ADR 0036): its panel and the ring on the
  // sky are there only while it is, and on a short window the panel takes a
  // side of the sky.
  const [raised, setRaised] = useState(false)
  const room = useMemo(() => (short && raised ? { ...measured, aside: FAR_ASIDE } : measured), [short, raised, measured])

  // What aiming a flight reads, for callbacks that must stay stable -- the
  // sky's `onPick` among them, which would rebuild the canvas if it changed.
  const sight = useRef<{ layout: typeof layout; room: Room; state: SkyState | null }>({ layout: 'wide', room, state: null })
  useEffect(() => {
    sight.current = { layout, room, state }
  }, [layout, room, state])

  // Where the camera goes to show a star: the star itself, or on a phone the
  // place that puts it in the sky its card's sheet and the column leave free.
  const aim = useCallback((star: { x: number; y: number }, scale: number): View => {
    const { layout, room, state } = sight.current
    if (layout === 'wide' || !state) return { x: star.x, y: star.y, scale }
    return aimInto(star, scale, state, room, freeRoom(layout, room))
  }, [])

  // Read once, before anything renders: the opening view must reach the sky
  // on its first frame, not after a flight from somewhere else. A lazy
  // useState rather than a ref, because this value is read while rendering.
  const [opened] = useState(readLocation)

  // Which standalone page is showing, if any. Seeded from the address so a
  // link in a letter lands on the right one, and closable back to the sky.
  const [page, setPage] = useState<Page>(() => readPage(window.location.pathname, window.location.search))

  // Leaving a page puts the address back on the map, so the next thing that
  // writes the location does not fight with a stale `/confirm?token=...`.
  const leavePage = useCallback(() => {
    setPage(null)
    window.history.replaceState(null, '', '/')
  }, [])

  const openCharter = useCallback(() => {
    count('charter_read')
    setPage({ kind: 'charter' })
    window.history.replaceState(null, '', '/charter')
  }, [])

  // The admin page, for the accounts that run this stand: the panel shows them
  // the way in, everyone else reaches it only by its address.
  const openStand = useCallback(() => {
    setPage({ kind: 'admin' })
    window.history.replaceState(null, '', '/admin')
  }, [])

  // ------------------------------------------------------------- listening
  // One player for the whole sky: what it plays survives closing the card and
  // flying somewhere else, which is what listening to the sky means.
  const [listening, setListening] = useState<Listening | null>(null)
  const [listenNote, setListenNote] = useState<string | null>(null)
  const [tuning, setTuning] = useState<'signal' | 'dark' | null>(null)

  // Read by callbacks that must stay stable -- the sky's `onPick` among them,
  // which would rebuild the canvas if it changed -- so they read these rather
  // than closing over the state.
  const listeningRef = useRef<Listening | null>(null)
  const pickedRef = useRef<Place | null>(null)
  useEffect(() => {
    listeningRef.current = listening
    pickedRef.current = picked
  }, [listening, picked])

  // Which request is current. A radio or a signal that arrives after the
  // listener stopped, or started something else, is dropped rather than
  // bringing back what they turned off.
  const generation = useRef(0)

  // The stars that would not play since something last did. One or two is a
  // channel taken down; many is YouTube out of reach, and a radio skipping its
  // whole queue in seconds helps nobody (see `givesUp`).
  const broken = useRef(new Set<number>())
  // The channels known to be silent, for the queues to come: what this browser
  // found in the last month, and what this visit has. One joins them only once
  // another has played after it -- silence before that may as well be the
  // connection -- and until then it waits in `quiet`, or in `refused` when the
  // channel did answer and it was its video that would not play here: that is
  // worth passing over today and no longer.
  const [knownSilent] = useState(silentChannels)
  const silent = useRef(knownSilent)
  const quiet = useRef(new Set<string>())
  const refused = useRef(new Set<string>())
  const startAfresh = useCallback(() => {
    generation.current += 1
    broken.current.clear()
    quiet.current.clear()
    refused.current.clear()
    return generation.current
  }, [])
  // The last star that really sounded, which is what tells a channel that will
  // not play from one that stopped playing.
  const sounded = useRef<number | null>(null)

  // Reaching a signal's star, by any path, is what reveals its name. Written
  // to the ref at once as well: the sky reports every frame, and the next one
  // must not find the same star a second time.
  const reach = useCallback((id: number) => {
    const current = listeningRef.current
    if ((current?.kind !== 'signal' && current?.kind !== 'dark') || current.found || sounding(current)?.id !== id) return
    count(current.kind === 'dark' ? 'dark_found' : 'signal_found')
    listeningRef.current = { ...current, found: true }
    setListening(listeningRef.current)
  }, [])

  const onPick = useCallback(
    (star: Star | null) => {
      setPicked(star)
      if (!star) return
      count('card_opened')
      reach(star.artistId)
      setTools(false)
      // A star picked on the map is already on screen; flying to it would yank
      // the view out from under the click. Except on a phone, where the card
      // comes over a good part of the sky and may well cover the star it is
      // about: there the view moves just enough to keep it in sight, at the
      // distance it was picked from.
      const { layout, state } = sight.current
      if (layout !== 'wide' && state) setTarget(aim(star, state.view.scale))
    },
    [reach, aim]
  )

  // What the sky is doing, every frame it changes. A signal from the dark is
  // reached here, by coming close enough to it: the star opens its card as if
  // it had been picked, because that is what walking up to it is.
  //
  // Stable, like everything the sky is handed: the render loop lives outside
  // React, and a new function every render would tear the canvas down and build
  // it again.
  const onState = useCallback(
    (next: SkyState) => {
      setState(next)
      const current = listeningRef.current
      const star = faint(current) ? sounding(current) : null
      if (!star) return
      const { layout, room } = sight.current
      if (signalFrom(pointedAt(layout, room, next), star).reached) onPick({ artistId: star.id, x: star.x, y: star.y, brightness: 0, year: 0 })
    },
    [onPick]
  )

  // A star chosen by name or arrived at by link has to be found first.
  const goTo = useCallback(
    (star: Place) => {
      setPicked(star)
      count('card_opened')
      setTools(false)
      setTarget(aim(star, 8))
      reach(star.artistId)
    },
    [reach, aim]
  )

  const goToStation = useCallback((station: Station) => goTo({ artistId: station.id, x: station.x, y: station.y }), [goTo])

  const stopListening = useCallback(() => {
    generation.current += 1
    setListening(null)
    setListenNote(null)
    setTuning(null)
  }, [])

  const startRadio = useCallback(
    (source: RadioSource) => {
      const mine = startAfresh()
      const seed = newSeed()
      setListenNote(null)
      fetchRadio(source, seed).then(
        stations => {
          if (mine !== generation.current) return
          if (stations.length === 0) {
            setListenNote(t('listen.silent', { name: source.name }))
            return
          }
          count('radio_started')
          setListening({ kind: 'radio', source, stations: worthTrying(stations, silent.current), at: 0, seed })
        },
        () => {
          if (mine === generation.current) setListenNote(t('listen.failed'))
        }
      )
    },
    [startAfresh, t]
  )

  // One star's own channels, as they are worth trying.
  const playStar = useCallback((star: Station) => {
    const [station = star] = worthTrying([star], silent.current)
    setListening({ kind: 'channel', station })
  }, [])

  // The card is always the picked star's, so its place comes from there.
  const playChannel = useCallback(
    (channels: string[], name: string, mbid: string) => {
      const star = pickedRef.current
      if (!star) return
      startAfresh()
      count('listen_opened')
      setListenNote(null)
      playStar({ id: star.artistId, mbid, name, x: star.x, y: star.y, channels })
    },
    [startAfresh, playStar]
  )

  const tuneSignal = useCallback(() => {
    const mine = startAfresh()
    const day = localDay(new Date())
    setTuning('signal')
    setListenNote(null)
    fetchSignal(day).then(
      stars => {
        if (mine !== generation.current) return
        setTuning(null)
        // The day's list is everyone's, in one order; the ones known here to
        // be silent are what the player would only have passed over.
        const stations = worthTrying(stars, silent.current)
        const first = stations[0]
        if (!first) {
          setListenNote(t('listen.noSignal'))
          return
        }
        count('signal_heard')
        // A listener already looking at the star has found it.
        setListening({ kind: 'signal', stations, at: 0, day, found: pickedRef.current?.artistId === first.id })
      },
      () => {
        if (mine !== generation.current) return
        setTuning(null)
        setListenNote(t('listen.failed'))
      }
    )
  }, [startAfresh, t])

  // The radio from the dark: another star out of it at every press, faint and
  // unnamed until the view has come close to it.
  const tuneDark = useCallback(() => {
    const mine = startAfresh()
    setTuning('dark')
    setListenNote(null)
    fetchDarkSignal().then(
      stars => {
        if (mine !== generation.current) return
        setTuning(null)
        const stations = worthTrying(stars, silent.current)
        const first = stations[0]
        if (!first) {
          setListening(null)
          setListenNote(t('listen.noDark'))
          return
        }
        count('dark_heard')
        sounded.current = null
        setListening({ kind: 'dark', stations, at: 0, found: pickedRef.current?.artistId === first.id })
      },
      (failure: unknown) => {
        if (mine !== generation.current) return
        setTuning(null)
        setListenNote(explain(failure, 'listen.failed'))
      }
    )
  }, [startAfresh, t])

  // The radio one station along. Past the end of the queue it carries on into
  // a fresh one on a new seed; the view goes along only for a listener whose
  // open card is the star that was playing.
  const moveRadio = useCallback(
    (by: 1 | -1) => {
      const current = listeningRef.current
      if (current?.kind !== 'radio') return
      const from = sounding(current)
      const carryOn = (next: Listening) => {
        setListening(next)
        const to = sounding(next)
        if (to && follows(pickedRef.current?.artistId ?? null, from)) goToStation(to)
      }
      const next = stepRadio(current, by)
      if (next) {
        carryOn(next)
        return
      }
      if (by === -1) return
      const mine = generation.current
      const seed = newSeed()
      fetchRadio(current.source, seed).then(
        fresh => {
          if (mine !== generation.current) return
          if (fresh.length === 0) {
            stopListening()
            setListenNote(t('listen.silent', { name: current.source.name }))
            return
          }
          carryOn(refill(current, worthTrying(fresh, silent.current), seed))
        },
        () => {
          if (mine === generation.current) setListenNote(t('listen.failed'))
        }
      )
    },
    [goToStation, stopListening, t]
  )

  const onEnded = useCallback(() => moveRadio(1), [moveRadio])

  const hasAccount = me !== null
  const onPlaying = useCallback(
    (channel: string | null, beside: string[]) => {
      const star = sounding(listeningRef.current)
      const playing = channel === null ? (star?.channels ?? []) : [channel]
      const found = foundSilent([...quiet.current, ...beside], silent.current, playing)
      for (const one of playing) refused.current.delete(one)
      for (const one of [...found, ...refused.current]) silent.current.add(one)
      if (found.length > 0) {
        rememberSilent(found)
        // Only an account's word is counted, and it is not worth a line on the
        // screen when it does not arrive: the next listener finds out again.
        if (hasAccount) reportSilent(found).catch(() => undefined)
      }
      if (channel !== null && silent.current.delete(channel)) forgetSilent(channel)
      broken.current.clear()
      quiet.current.clear()
      refused.current.clear()
      sounded.current = star?.id ?? null
      setListenNote(null)
    },
    [hasAccount]
  )

  // A radio skips a station that will not play, and the signal falls back to
  // the next star of the day's list -- the same fallback for everyone, so the
  // signal stays one signal. A signal from the dark falls back to another star
  // somewhere else, but only before it has sounded or been reached. A channel
  // says so and stays: the star is still worth going to.
  const onBroken = useCallback((unheard: string[]) => {
    const current = listeningRef.current
    for (const channel of sounding(current)?.channels ?? []) (unheard.includes(channel) ? quiet : refused).current.add(channel)
    if (current?.kind === 'dark') {
      const next = anotherSignal(current, sounded.current === sounding(current)?.id)
      if (next) setListening({ ...next, found: pickedRef.current?.artistId === sounding(next)?.id })
      else setListenNote(t('listen.unplayable'))
      return
    }
    if (current?.kind === 'signal') {
      const at = current.at + 1
      const next = current.stations[at]
      if (next) setListening({ ...current, at, found: pickedRef.current?.artistId === next.id })
      else setListenNote(t('listen.unplayable'))
      return
    }
    if (current?.kind !== 'radio') {
      setListenNote(t('listen.unplayable'))
      return
    }
    const star = sounding(current)
    if (star) broken.current.add(star.id)
    const over = givesUp(current, broken.current)
    if (over) {
      stopListening()
      setListenNote(over === 'lost' ? t('listen.lost') : t('listen.mute', { name: current.source.name }))
      return
    }
    moveRadio(1)
  }, [moveRadio, stopListening, t])

  // A star named somewhere without its place — a neighbour on a card, a
  // shared neighbour in a comparison — is looked up and then flown to. A star
  // the layout left out has nowhere to fly, so nothing happens rather than a
  // flight to the origin.
  const openById = useCallback(
    (id: number) => {
      void fetchStars([id]).then(
        ([hit]) => {
          if (hit?.x != null && hit.y != null) goTo({ artistId: hit.id, x: hit.x, y: hit.y })
        },
        () => undefined
      )
    },
    [goTo]
  )

  const region = useRegion(state?.visible ?? null)
  const playing = sounding(listening)
  // A signal from the dark not reached yet is nowhere on the map: the bars and
  // the bearing are all there is to go by.
  const distant = faint(listening) ? playing : null
  const onMap = distant ? null : playing
  const signal = distant && state ? signalFrom(pointedAt(layout, room, state), distant) : null

  // The last star picked, kept after its card is closed: the sheet a card
  // lives in on a phone slides away with the card still in it.
  // Adjusted while rendering, which is how React asks for state that follows
  // a prop to be kept.
  const [shownCard, setShownCard] = useState<Place | null>(null)
  if (picked && picked !== shownCard) setShownCard(picked)

  // ---------------------------------------------------------- instruments
  const [instruments, setInstruments] = useState<InstrumentSettings>({ lens: false, until: null })

  // The whole sky small, for the minimap, and the names written on it. Both
  // arrive once the sky has loaded, so the names are asked for in the same
  // cut the tiles came from.
  const [overview, setOverview] = useState<Overview | null>(null)
  const [allLabels, setLabels] = useState<Label[]>([])
  const onOverview = useCallback((next: Overview) => {
    setOverview(next)
    void fetchLabels(next.sky).then(setLabels, () => undefined)
  }, [])

  // ------------------------------------------------------------ comparison
  // A star held up for comparison waits here until a second one is opened.
  const [pinned, setPinned] = useState<Side | null>(null)
  const [comparing, setComparing] = useState<[Side, Side] | null>(null)

  // -------------------------------------------------------------- dossiers
  // A station opened into a page over the sky. Seeded from the address, so a
  // link to a label or a scene lands on it.
  const [dossier, setDossier] = useState<DossierTarget | null>(() => opened.dossier ?? null)

  const openDossier = useCallback((next: DossierTarget) => {
    count('dossier_opened')
    setDossier(next)
  }, [])

  // Stars marked on the sky: a station's roster, with the dossier it came
  // from so the panel can lead back to it, or the stars someone has heard,
  // which came from no page and have nowhere to lead back to.
  const [gathering, setGathering] = useState<{ back: DossierTarget | null; name: string; points: { x: number; y: number }[] } | null>(null)
  const gatheringPoints = useMemo(() => gathering?.points ?? [], [gathering])

  // One count for a dossier arrived at by link, as for one opened by hand.
  useEffect(() => {
    if (opened.dossier) count('dossier_opened')
  }, [opened])

  // ----------------------------------------------------------------- route
  const [route, setRoute] = useState<number[]>(() => opened.route ?? [])
  const [stops, setStops] = useState<Hit[]>([])
  const [routeAt, setRouteAt] = useState<number | null>(null)

  // Arriving by a route link opens its first stop, once — the link is a walk,
  // and a walk starts somewhere. Done where the stops land rather than in an
  // effect watching them, so it happens exactly when they are known.
  const routeOpened = useRef(false)

  // The names and places of the stops, asked for in one request whenever the
  // route changes. Ids the canon does not know drop out of the list — one
  // stale stop in a link someone sent should not erase the rest of the walk.
  useEffect(() => {
    if (route.length === 0) return
    const abort = new AbortController()
    fetchStars(route, abort.signal).then(hits => {
      setStops(hits)
      if (routeOpened.current || !opened.route) return
      routeOpened.current = true
      count('route_opened')
      const first = hits[0]
      if (opened.view || first?.x == null || first.y == null) return
      setRouteAt(0)
      goTo({ artistId: first.id, x: first.x, y: first.y })
    }, () => undefined)
    return () => abort.abort()
  }, [route, opened, goTo])

  // An empty route shows no stops, whatever the last answer held: derived
  // here rather than cleared in the effect, so there is one moment it changes.
  const shownStops = useMemo(() => (route.length === 0 ? [] : stops), [route, stops])

  // Placed stops only: a line can only be drawn through stars that have a
  // place on this sky.
  const routeLine = useMemo(
    () => shownStops.filter(stop => stop.x != null && stop.y != null).map(stop => ({ x: stop.x ?? 0, y: stop.y ?? 0 })),
    [shownStops]
  )

  const goToStop = useCallback(
    (index: number) => {
      const stop = shownStops[index]
      if (!stop || stop.x == null || stop.y == null) return
      setRouteAt(index)
      goTo({ artistId: stop.id, x: stop.x, y: stop.y })
    },
    [shownStops, goTo]
  )

  // A link to a star carries an id, not a position: the card knows where it
  // is, so the position is fetched and the camera flies there.
  useEffect(() => {
    const { artistId, view } = opened
    if (artistId === null) return
    const abort = new AbortController()
    fetchArtist(artistId, abort.signal)
      .then(artist => {
        const at = artist.position
        setPicked({ artistId, x: at?.x ?? 0, y: at?.y ?? 0 })
        // A fragment in the link wins: it says where the sender was looking,
        // which may be a wide view holding this star among others.
        if (!view && at) setTarget(aim(at, 8))
      })
      .catch(() => {
        // A link to a star that is not there opens the sky rather than an
        // error: the sky is still worth looking at.
      })
    return () => abort.abort()
  }, [opened, aim])

  // How the marked star is drawn. Without an account this is remembered per
  // browser, as it always was; with one it follows the person to their next
  // machine. Reads are guarded because storage can be refused outright.
  const [shape, setShape] = useState<HaloShape>(() => remembered('lyrid.halo.shape', HALO_SHAPES[0], HALO_SHAPES))
  const [colour, setColour] = useState<[number, number, number]>(() => {
    const names = HALO_COLOURS.map(option => option.name)
    const name = remembered('lyrid.halo.colour', HALO_DEFAULT.name, names)
    return (HALO_COLOURS.find(option => option.name === name) ?? HALO_DEFAULT).rgb
  })

  // What the account already holds, so a save is only sent when something has
  // actually changed. A ref rather than state: nothing renders from it.
  const savedCamera = useRef<{ x: number; y: number; scale: number } | null>(null)

  // Whatever the profile says, applied to the sky. Called on sign-in and once
  // at startup for a session that is already open.
  const adopt = useCallback((profile: Me | null) => {
    setMe(profile)
    savedCamera.current = profile?.camera ?? null
    if (!profile) return

    if (profile.halo_shape && (HALO_SHAPES as readonly string[]).includes(profile.halo_shape)) {
      setShape(profile.halo_shape as HaloShape)
    }
    const named = HALO_COLOURS.find(option => option.name === profile.halo_colour)
    if (named) setColour(named.rgb)

    // The link wins over the saved camera. A fragment in the address was put
    // there by whoever sent it and says where to look; the saved camera is
    // only where this person happened to stop last time, and overriding a
    // shared view with it would make every link open somewhere else.
    if (profile.camera && !opened.view && opened.artistId === null) {
      setTarget(profile.camera)
    }
  }, [opened])

  // ------------------------------------------------------------------- fog
  // Whose sky this is. Kept with the account it belongs to, for the reason the
  // listening below is: signing in as someone else must not show the last
  // person's stars for the moment before the next answer arrives.
  const [heldSky, setHeldSky] = useState<{ user: number; sky: PersonalSky } | null>(null)
  const person = me?.id ?? null
  const exploring = me?.mode === 'explore'
  const refreshSky = useCallback(
    (signal?: AbortSignal) => {
      if (person === null) return
      // Personal and optional: the fog stays as it was until the next answer,
      // which comes sooner than the next five minutes when this one failed.
      retrying(() => fetchPersonalSky(signal), signal).then(sky => setHeldSky({ user: person, sky }), () => undefined)
    },
    [person]
  )
  useEffect(() => {
    if (!exploring) return
    const abort = new AbortController()
    refreshSky(abort.signal)
    // The ledger grows in the background, as the listening panel knows.
    const timer = window.setInterval(() => refreshSky(abort.signal), 5 * 60_000)
    return () => {
      abort.abort()
      window.clearInterval(timer)
    }
  }, [exploring, refreshSky])

  // What this browser heard before anyone signed in moves into the account at
  // any sign-in, and is forgotten only once the server has said it holds it: a
  // request that fails leaves it here for the next visit.
  useEffect(() => {
    if (person === null) return
    const stars = rememberedStars()
    if (stars.length === 0) return
    bringOpenings(stars).then(
      () => {
        forget()
        refreshSky()
      },
      () => undefined
    )
  }, [person, refreshSky])

  // --------------------------------------------------------- expedition
  // The home port and the contracts, kept with the account they belong to for
  // the reason the sky above is. Read with the sky, because every opening that
  // changes one can change the other.
  const [heldExpedition, setHeldExpedition] = useState<{ user: number; expedition: ExpeditionState } | null>(null)
  const lastExpedition = useRef<{ user: number; expedition: ExpeditionState } | null>(null)
  // Contracts fulfilled while this page was open, and the ones put away since:
  // a contract fulfilled is worth seeing once, at the moment it happened.
  const [fulfilledHere, setFulfilledHere] = useState<ReadonlySet<number>>(() => new Set())
  const [putAway, setPutAway] = useState<ReadonlySet<number>>(() => new Set())
  const keepExpedition = useCallback((user: number, next: ExpeditionState) => {
    const before = lastExpedition.current
    if (before?.user === user) {
      const fresh = newlyFulfilled(before.expedition, next)
      if (fresh.length > 0) {
        fresh.forEach(() => count('contract_done'))
        setFulfilledHere(current => new Set([...current, ...fresh]))
      }
    }
    lastExpedition.current = { user, expedition: next }
    setHeldExpedition(lastExpedition.current)
  }, [])
  const refreshExpedition = useCallback(
    (signal?: AbortSignal) => {
      if (person === null) return
      retrying(() => fetchExpedition(signal), signal).then(next => keepExpedition(person, next), () => undefined)
    },
    [person, keepExpedition]
  )
  useEffect(() => {
    if (!exploring) return
    const abort = new AbortController()
    refreshExpedition(abort.signal)
    return () => abort.abort()
  }, [exploring, refreshExpedition])
  const expedition = heldExpedition && heldExpedition.user === person ? heldExpedition.expedition : NO_EXPEDITION

  // ------------------------------------------------------------------ ship
  // The ship, kept with the account it belongs to for the reason the sky is,
  // with how it came to where it stands: a hop glides there on the sky, a
  // jump or a fresh answer is simply there. Asked for once the expedition has
  // begun, and again whenever its fuel can have changed -- a star opened here,
  // the ledger read again in the background (ADR 0032).
  const [heldShip, setHeldShip] = useState<{ user: number; ship: Ship; arrival: 'glide' | 'jump' } | null>(null)
  const [flying, setFlying] = useState(false)
  const [shipNote, setShipNote] = useState<string | null>(null)
  // The route the panel showed last, so "next route" walks through them.
  const [lastRoute, setLastRoute] = useState<number | null>(null)
  // Which flight is current: an answer to a refresh asked before a flight
  // landed is older than the flight, and is dropped.
  const shipGeneration = useRef(0)
  const launched = exploring && me?.home_port != null
  const refreshShip = useCallback(
    (signal?: AbortSignal) => {
      if (person === null) return
      const mine = shipGeneration.current
      retrying(() => fetchShip(signal), signal).then(
        next => {
          if (mine === shipGeneration.current) setHeldShip({ user: person, ship: next, arrival: 'jump' })
        },
        () => undefined
      )
    },
    [person]
  )
  useEffect(() => {
    if (!launched) return
    const abort = new AbortController()
    refreshShip(abort.signal)
    const timer = window.setInterval(() => refreshShip(abort.signal), 5 * 60_000)
    return () => {
      abort.abort()
      window.clearInterval(timer)
    }
  }, [launched, refreshShip])
  const ship = launched && heldShip?.user === person ? heldShip.ship : null
  const arrival = heldShip?.arrival ?? 'jump'
  const shipLight = useMemo(() => {
    const at = shipPlace(ship)
    return ship && at ? { ...at, routes: ship.routes.map(route => ({ artistId: route.id, x: route.x, y: route.y })) } : null
  }, [ship])
  const shipOnSky = useMemo<ShipOnSky | null>(() => (shipLight ? { ...shipLight, arrival } : null), [shipLight, arrival])

  // --------------------------------------------------------------- economy
  // The light and research there is to spend, and what was bought with them
  // (ADR 0035), kept with the account they belong to for the reason the sky
  // is. Asked for once the ship exists, and again whenever either can have
  // grown: a contract fulfilled, the ledger read again in the background.
  const [heldEconomy, setHeldEconomy] = useState<{ user: number; economy: Economy } | null>(null)
  const [upgrading, setUpgrading] = useState(false)
  const refreshEconomy = useCallback(
    (signal?: AbortSignal) => {
      if (person === null) return
      retrying(() => fetchEconomy(signal), signal).then(next => setHeldEconomy({ user: person, economy: next }), () => undefined)
    },
    [person]
  )
  useEffect(() => {
    if (!launched) return
    const abort = new AbortController()
    refreshEconomy(abort.signal)
    const timer = window.setInterval(() => refreshEconomy(abort.signal), 5 * 60_000)
    return () => {
      abort.abort()
      window.clearInterval(timer)
    }
  }, [launched, refreshEconomy])
  const economy = launched && heldEconomy?.user === person ? heldEconomy.economy : null
  const open = useMemo(() => openInstruments(me?.mode, economy), [me?.mode, economy])
  const openUpgrades = useMemo(() => (launched ? () => setUpgrading(true) : null), [launched])
  // ------------------------------------------------------- far instruments
  // The telescope and the probes (ADR 0036).
  const far = useFar(person, launched)
  const { telescope, probes, look, send, refreshProbes } = far
  const [farBusy, setFarBusy] = useState<'look' | 'probe' | null>(null)
  const [farNote, setFarNote] = useState<string | null>(null)
  const raiseTelescope = useCallback(() => {
    setRaised(up => !up)
    setFarNote(null)
    // On a phone the panel stands on the sky, which a sheet would cover.
    if (sight.current.layout !== 'wide') {
      setTools(false)
      setPicked(null)
    }
  }, [])
  const farSight = useMemo<FarSight | undefined>(
    () => (telescope || probes ? { field: telescope?.field ?? 0, looks: telescope?.looks ?? [], readings: probes?.readings ?? [] } : undefined),
    [telescope, probes]
  )
  const reticle = useMemo<Reticle | null>(
    () => (raised && telescope ? { ...clearMiddle(layout, room), radius: telescope.field } : null),
    [raised, telescope, layout, room]
  )

  // A look costs light, so the balance is asked for again; what it showed is
  // said in words as well as drawn.
  const takeLook = useCallback(() => {
    const { layout, room, state } = sight.current
    if (!state || !telescope) return
    setFarBusy('look')
    setFarNote(null)
    look(pointedAt(layout, room, state))
      .then(
        seen => {
          count('telescope_looked')
          refreshEconomy()
          const names = namesIn(allLabels, seen, telescope.field)
          setFarNote(names.length > 0 ? t('far.shown', { names: names.join(', ') }) : t('far.shownNameless'))
        },
        (failure: unknown) => setFarNote(explain(failure, 'far.lookFailed'))
      )
      .finally(() => setFarBusy(null))
  }, [telescope, look, refreshEconomy, allLabels, t])

  const launchProbe = useCallback(() => {
    const { layout, room, state } = sight.current
    if (!state) return
    setFarBusy('probe')
    setFarNote(null)
    send(pointedAt(layout, room, state))
      .then(
        next => {
          count('probe_sent')
          setFarNote(t('far.sent', { count: next.probes[0]?.reads ?? 0 }))
        },
        (failure: unknown) => setFarNote(explain(failure, 'far.sendFailed'))
      )
      .finally(() => setFarBusy(null))
  }, [send, t])

  // A purchase changes what the ship reaches, how many contracts the day's
  // board holds and how many probes the bay sends, so all three are asked for
  // again.
  const onBought = useCallback(
    (next: Economy) => {
      if (person !== null) setHeldEconomy({ user: person, economy: next })
      refreshShip()
      refreshExpedition()
      refreshProbes()
    },
    [person, refreshShip, refreshExpedition, refreshProbes]
  )
  const priceOf = useCallback((item: Item) => economy?.items.find(offer => offer.item === item)?.price ?? null, [economy])
  // What the sky draws: a lens not bought is not drawn, whatever the switch
  // was left at.
  // A contract fulfilled here paid its research.
  useEffect(() => {
    if (fulfilledHere.size > 0) refreshEconomy()
  }, [fulfilledHere, refreshEconomy])
  const drawnInstruments = useMemo<InstrumentSettings>(
    () => ({ lens: instruments.lens && open.eraLens, until: open.timeMachine ? instruments.until : null }),
    [instruments, open]
  )

  const personal = heldSky && heldSky.user === person ? heldSky.sky : EMPTY_SKY
  const skyLoaded = heldSky?.user === person
  const contracts = exploring ? contractsToShow(expedition, fulfilledHere, putAway) : []
  const skyExtent = overview?.sky ?? null
  const fog = useMemo(
    () => (exploring && skyExtent ? buildFog(skyExtent, personal, shipLight, farSight) : null),
    [exploring, skyExtent, personal, shipLight, farSight]
  )
  const labels = useMemo(() => (fog ? chartLabels(allLabels, fog, t('fog.uncharted')) : allLabels), [fog, allLabels, t])
  // Nowhere this person has been, so the player has no radio to offer for it;
  // and the compass does not name it, unless the telescope has looked there.
  const dark = fog !== null && state !== null && !chartedAt(fog, state.view.x, state.view.y)
  const nameless = dark && !seenAt(fog, state.view.x, state.view.y)

  // A star was heard. With an account it goes to the server, without one it stays
  // in this browser, and in the creative mode there is no progress to keep.
  const meRef = useRef<Me | null>(null)
  const fogRef = useRef(fog)
  useEffect(() => {
    meRef.current = me
    fogRef.current = fog
  }, [me, fog])
  const light = useCallback(
    (star: { id?: number; mbid: string; name: string }, how: How, reveal: boolean) => {
      const who = meRef.current
      if (!who) {
        if (rememberStar(star.mbid)) count('star_opened')
        return
      }
      if (who.mode === 'create') return
      if (star.id !== undefined && fogRef.current?.opened.has(star.id)) return
      openStar(star.mbid, how).then(
        () => {
          count('star_opened')
          refreshSky()
          refreshExpedition()
          // A new star heard is fuel.
          refreshShip()
          if (reveal && who.mode === 'explore') setListenNote(t('fog.lit', { name: star.name }))
        },
        // Heard all the same, and the next listen says so again.
        () => undefined
      )
    },
    [refreshSky, refreshExpedition, refreshShip, t]
  )

  // A hop along a route: the ship glides there, the camera goes with it and
  // the card of the star it came to opens -- landing is the next thing to do.
  const hopTo = useCallback(
    (route: ShipRoute) => {
      if (person === null) return
      shipGeneration.current += 1
      setFlying(true)
      setShipNote(null)
      hop(route.mbid)
        .then(
          flown => {
            count('ship_flown')
            setHeldShip({ user: person, ship: flown.ship, arrival: 'glide' })
            setLastRoute(null)
            const at = shipPlace(flown.ship)
            if (at && flown.ship.star.id !== null) goTo({ artistId: flown.ship.star.id, ...at })
          },
          (failure: unknown) => {
            setShipNote(explain(failure, 'ship.failed'))
            refreshShip()
          }
        )
        .finally(() => setFlying(false))
    },
    [person, goTo, refreshShip]
  )

  // A blind jump: how it came out is the server's word, said in the panel and
  // on the card of wherever the ship came out.
  const jump = useCallback(() => {
    if (person === null) return
    shipGeneration.current += 1
    setFlying(true)
    setShipNote(null)
    jumpBlind()
      .then(
        flown => {
          count('blind_jumped')
          setHeldShip({ user: person, ship: flown.ship, arrival: 'jump' })
          setLastRoute(null)
          const { outcome, cost } = flown.flight
          if (outcome === 'lost') {
            setShipNote(t('ship.lost', { cost }))
            return
          }
          setShipNote(t(outcome === 'bonus' ? 'ship.bonus' : 'ship.arrived'))
          const at = shipPlace(flown.ship)
          if (at && flown.ship.star.id !== null) goTo({ artistId: flown.ship.star.id, ...at })
        },
        (failure: unknown) => {
          setShipNote(explain(failure, 'ship.failed'))
          refreshShip()
        }
      )
      .finally(() => setFlying(false))
  }, [person, goTo, refreshShip, t])

  const showNextRoute = useCallback(() => {
    const next = nextRoute(ship, id => fogRef.current?.opened.has(id) ?? false, lastRoute)
    if (!next) return
    setLastRoute(next.id)
    goTo({ artistId: next.id, x: next.x, y: next.y })
  }, [ship, lastRoute, goTo])

  const showShip = useCallback(() => {
    const at = shipPlace(ship)
    if (ship && at && ship.star.id !== null) goTo({ artistId: ship.star.id, ...at })
  }, [ship, goTo])
  const onHeard = useCallback(
    (station: Station) => {
      // The signal keeps its name until the listener reaches it, and a note
      // saying who just lit up would give it away.
      const current = listeningRef.current
      light(station, 'played', !(current?.kind === 'signal' && !current.found))
    },
    [light]
  )
  const onFollow = useCallback((mbid: string, name: string) => light({ mbid, name }, 'followed', false), [light])

  // The question of the mode, put off for this visit if the person says so.
  const [modeLater, setModeLater] = useState(false)
  // And the expedition's first question, the same way.
  const [expeditionLater, setExpeditionLater] = useState(false)

  // The expedition has begun: the home port is lit, the camera lands on it,
  // and its own channel plays -- the landing of the Vision, "a full track on
  // YouTube". A star with no channel that embeds says so, and its card offers
  // the links out.
  const onBegun = useCallback(
    (next: ExpeditionState, star: Hit) => {
      if (person === null) return
      setMe(current => current && { ...current, home_port: next.home?.mbid ?? star.mbid })
      keepExpedition(person, next)
      refreshSky()
      const home = next.home
      const id = home?.id ?? star.id
      const x = home?.x ?? star.x
      const y = home?.y ?? star.y
      const name = home?.name ?? star.name
      if (x === null || y === null) return
      goTo({ artistId: id, x, y })
      startAfresh()
      if (home && home.channels.length > 0) {
        count('listen_opened')
        setListenNote(t('expedition.landed', { name }))
        playStar({ id, mbid: home.mbid, name, x, y, channels: home.channels })
      } else {
        setListening(null)
        setListenNote(t('expedition.silent', { name }))
      }
    },
    [person, keepExpedition, refreshSky, goTo, startAfresh, playStar, t]
  )

  // What the signed-in person's listening has come to. Read when someone signs
  // in, and again every few minutes while they stay: the server reads
  // ListenBrainz in the background, so the light can grow with nobody
  // pressing anything.
  //
  // Kept with the account it belongs to, so that signing out -- or in as
  // someone else -- shows nothing of the previous person's listening even for
  // the moment before the next summary arrives.
  const [heldScrobbles, setHeldScrobbles] = useState<{ user: number; listening: Scrobbles } | null>(null)
  const signedIn = me?.id ?? null
  const scrobbles = heldScrobbles && heldScrobbles.user === signedIn ? heldScrobbles.listening : null
  const setScrobbles = useCallback(
    (listening: Scrobbles) => {
      if (signedIn !== null) setHeldScrobbles({ user: signedIn, listening })
    },
    [signedIn]
  )
  useEffect(() => {
    if (signedIn === null) return
    const abort = new AbortController()
    const refresh = () => {
      fetchListening(abort.signal)
        .then(listening => setHeldScrobbles({ user: signedIn, listening }))
        // The panel waits rather than shows an error: the account and the
        // sky work without it, and the next refresh will try again.
        .catch(() => undefined)
    }
    refresh()
    const timer = window.setInterval(refresh, 5 * 60_000)
    return () => {
      abort.abort()
      window.clearInterval(timer)
    }
  }, [signedIn])

  // The part of the sky the panels leave free, measured when it is needed:
  // right of the left column, below the header, above the dock (the compass
  // and the player, which sit along the bottom), and clear on the right of the
  // panel that names what is marked -- it appears with the marks, and nothing
  // else stays in the right column once the card is closed for them.
  const mainRef = useRef<HTMLElement>(null)
  const leftRef = useRef<HTMLDivElement>(null)
  const dockRef = useRef<HTMLDivElement>(null)
  const headerRef = useRef<HTMLElement>(null)
  const columnRef = useRef<HTMLDivElement>(null)

  // The phone arrangements' measurements, kept as the window turns and as the
  // player in the column starts and stops. `page` is here because a
  // standalone page takes the sky's elements away and closing it brings new
  // ones.
  useEffect(() => {
    const main = mainRef.current
    const column = columnRef.current
    if (!compact || !main || !column) return
    const measure = () => {
      const frame = main.getBoundingClientRect()
      const box = column.getBoundingClientRect()
      const next: Room = {
        width: Math.round(frame.width),
        height: Math.round(frame.height),
        column: {
          top: Math.round(box.top - frame.top),
          right: Math.round(box.right - frame.left),
          bottom: Math.round(box.bottom - frame.top),
        },
      }
      setMeasured(current =>
        current.width === next.width &&
        current.height === next.height &&
        current.column.top === next.column.top &&
        current.column.right === next.column.right &&
        current.column.bottom === next.column.bottom
          ? current
          : next
      )
    }
    const observer = new ResizeObserver(measure)
    observer.observe(main)
    observer.observe(column)
    measure()
    return () => observer.disconnect()
  }, [compact, page])

  const frame = useCallback((): Frame => {
    const main = mainRef.current?.getBoundingClientRect()
    if (!main) return WHOLE
    const column = columnRef.current?.getBoundingClientRect()
    if (sight.current.layout === 'narrow') {
      // Under the pieces at the top, with room for the panel that names what
      // is marked to join them, and above the menu button in the corner.
      const top = column ? column.bottom - main.top + GATHERING_ROW + EDGE : 0
      const bottom = leftRef.current ? main.bottom - leftRef.current.getBoundingClientRect().top + EDGE : 0
      return freeFrame(main.width, main.height, { left: EDGE, right: EDGE, top, bottom })
    }
    if (sight.current.layout === 'short') {
      // Right of the column, where the panel that names what is marked joins
      // the player, and under the search box.
      const left = column ? column.right - main.left + EDGE : 0
      const top = column ? column.top - main.top : 0
      return freeFrame(main.width, main.height, { left, right: EDGE, top, bottom: EDGE })
    }
    const left = leftRef.current ? leftRef.current.getBoundingClientRect().right - main.left + EDGE : 0
    const top = headerRef.current ? headerRef.current.getBoundingClientRect().bottom - main.top + EDGE : 0
    const bottom = dockRef.current ? main.bottom - dockRef.current.getBoundingClientRect().top + EDGE : 0
    return freeFrame(main.width, main.height, { left, right: GATHERING_PANEL + 2 * EDGE, top, bottom })
  }, [])

  // Rings a set of stars on the sky and frames them in the free part of it.
  const gather = useCallback(
    (stars: readonly Placed[], name: string, back: DossierTarget | null) => {
      if (!state) return
      const view = fitView(stars, state.visible, state.view, frame())
      if (!view) return
      setGathering({ back, name, points: stars.map(([, x, y]) => ({ x, y })) })
      setPicked(null)
      setTarget(view)
    },
    [state, frame]
  )

  // Rings what a probe has read, and frames it.
  const showReadings = useCallback(
    (sent: Probe) => {
      const read = (probes?.readings ?? []).filter(star => star.probe === sent.id)
      gather(
        read.map(star => [star.id, star.x, star.y] as const),
        t('far.ringName'),
        null
      )
    },
    [probes, gather, t]
  )

  // Rings every star the listening has named, and frames them.
  const showHeard = useCallback(() => {
    count('heard_shown')
    fetchHeardStars()
      .then(stars => gather(stars, t('listening.heardName'), null))
      .catch(() => undefined)
  }, [gather, t])

  // "Your sky": the home, the youth, a Last.fm file, the letter.
  const [yourSky, setYourSky] = useState(false)

  // What changed in the sky. Read once on arrival, so the status line can say
  // which edition this is; the dialog asks again whenever it opens.
  const [changes, setChanges] = useState<Changes | null>(null)
  const [changesOpen, setChangesOpen] = useState(false)
  useEffect(() => {
    const abort = new AbortController()
    // Asked again when it fails, or when it names no edition: a stand whose
    // canon is being replaced has none for a moment, and the status line kept
    // that moment until the next visit.
    retrying(() => fetchChanges(abort.signal), abort.signal, answer => answer.edition === null).then(setChanges, () => undefined)
    return () => abort.abort()
  }, [])

  const flyHome = useCallback(
    (star: PlacedStar) => {
      setYourSky(false)
      goTo({ artistId: star.id, x: star.x, y: star.y })
    },
    [goTo, setYourSky]
  )

  const showYouth = useCallback(
    (youth: Youth) => {
      setYourSky(false)
      gather(
        youth.stars.map(star => [star.id, star.x, star.y] as const),
        t('yourSky.youth.ringName', { from: youth.from, to: youth.to }),
        null
      )
    },
    [gather, t, setYourSky]
  )

  // One count for the visit, not one per render: a mechanic opened twice in a
  // session is two uses, but a component re-rendering is not.
  useEffect(() => {
    count('sky_opened')
  }, [])

  // Who is signed in. Asked of the server rather than read from storage: the
  // session cookie is HttpOnly, so this page cannot see it, and a local flag
  // would only be a guess about a cookie that may have expired.
  useEffect(() => {
    const abort = new AbortController()
    fetchMe(abort.signal).then(adopt, () => {
      // A visitor is the normal case and not an error; a server that cannot
      // answer leaves the sky anonymous, which still works.
    })
    return () => abort.abort()
  }, [adopt])

  const chooseShape = useCallback(
    (next: HaloShape) => {
      setShape(next)
      remember('lyrid.halo.shape', next)
      if (me) void saveProfile({ halo_shape: next }).catch(() => undefined)
    },
    [me]
  )

  const chooseColour = useCallback(
    (next: [number, number, number]) => {
      setColour(next)
      const named = HALO_COLOURS.find(c => c.rgb[0] === next[0] && c.rgb[1] === next[1] && c.rgb[2] === next[2])
      if (!named) return
      remember('lyrid.halo.colour', named.name)
      if (me) void saveProfile({ halo_colour: named.name }).catch(() => undefined)
    },
    [me]
  )

  // Handed up by the sky once its loop is running; stable, so the sky's effect
  // does not restart on every render.
  const captureRef = useRef<(() => Promise<Blob | null>) | null>(null)
  const onCapture = useCallback((capture: () => Promise<Blob | null>) => {
    captureRef.current = capture
  }, [])

  // The address follows the view, but never adds to history: the camera moves
  // on every pan and zoom, and a Back button that steps through hundreds of
  // camera positions is worse than no Back button at all.
  useEffect(() => {
    if (!state) return
    // A standalone page owns the address while it is up; letting the map
    // write over it would replace `/charter` with `/` on the first frame the
    // sky renders behind it.
    if (page) return
    const next = writeLocation({ artistId: picked?.artistId ?? null, view: state.view, route, dossier })
    if (next !== window.location.pathname + window.location.hash) {
      window.history.replaceState(null, '', next)
    }
  }, [state, picked, page, route, dossier])

  // Where the sky was left, saved for next time. The camera changes on every
  // frame, so this asks whether the view has really moved before spending a
  // request -- see `worthSaving`. The answer is compared against what the
  // account already holds rather than against the previous frame, or a slow
  // drift would never cross the threshold and never be saved at all.
  useEffect(() => {
    if (!me || !state) return
    const now = state.view
    if (!worthSaving(savedCamera.current, now)) return
    savedCamera.current = now
    void saveProfile({ camera: now }).catch(() => {
      // Nothing to say: the view is still on screen, and the next real move
      // tries again.
    })
  }, [me, state])

  // Checked first, and before anything else renders: an embed is a rectangle
  // in someone else's page and must not boot a sky behind it.
  if (page?.kind === 'embed') {
    return <Embed artistId={page.artistId} />
  }
  if (page?.kind === 'charter') {
    return <Charter me={me} onSignedOut={() => adopt(null)} onClose={leavePage} />
  }
  if (page?.kind === 'confirm') {
    return <ConfirmPage token={page.token} onClose={leavePage} />
  }
  if (page?.kind === 'reset') {
    return <ResetPage token={page.token} onClose={leavePage} />
  }
  if (page?.kind === 'stop') {
    return <StopLetterPage token={page.token} onClose={leavePage} />
  }
  if (page?.kind === 'admin') {
    return <AdminPage onClose={leavePage} />
  }

  // The card, on whichever surface this layout gives it.
  const card = (place: Place, sheet: boolean) => (
    // Keyed by the star: picking another one mounts a fresh card rather than
    // leaving the previous artist on screen while the new one loads.
    <StarCard
      key={place.artistId}
      className={sheet ? undefined : 'mb-auto min-h-0'}
      sheet={sheet}
      artistId={place.artistId}
      onClose={() => setPicked(null)}
      onOpen={openById}
      onAddToRoute={side => {
        if (route.length === 0) count('route_opened')
        setRoute(current => addStop(current, side.id))
      }}
      pinned={pinned}
      onPin={setPinned}
      onCompare={side => {
        if (!pinned) return
        count('stars_compared')
        setComparing([pinned, side])
      }}
      onListen={playChannel}
      onFollow={onFollow}
      onRadio={startRadio}
      onDossier={openDossier}
      sounding={onMap?.id ?? null}
      listener={scrobbles !== null && (scrobbles.link !== null || scrobbles.listens > 0)}
      fog={fog}
      ship={ship}
      shipNote={shipNote}
      onFly={hopTo}
      flying={flying}
      scanner={open.scanner}
      onUpgrades={openUpgrades}
    />
  )

  const compass = overview && state && (
    <Compass
      overview={overview}
      view={state.view}
      visible={state.visible}
      region={region}
      sounding={onMap}
      uncharted={nameless}
      fog={fog}
      onNavigate={setTarget}
    />
  )

  // What the expedition asks next. Calls to act rather than tools, so on a
  // phone they stay on the sky when the rest of the column goes behind the
  // menu button: above the button on a phone held upright, under the player
  // on one on its side. With the telescope raised there they make way for it:
  // held upright they stand right where it points.
  const prompts = (layout === 'wide' || !raised) && (
    <>
      {fog && skyLoaded && personal.opened.length === 0 && (
        <div className={cn(panelVariants(), 'glass flex w-56 shrink-0 flex-col gap-2 p-2')}>
          <p className="m-0 text-xs leading-relaxed text-text">{t('fog.hint')}</p>
          {asksForHome(me) && (
            <Button size="sm" variant="primary" className="self-start" onClick={() => setExpeditionLater(false)}>
              {t('expedition.begin')}
            </Button>
          )}
        </div>
      )}
      {/* The contract in hand: the expedition's way forward, above the list
          it points into. */}
      {fog && contracts.length > 0 && (
        <ContractBoard
          contracts={contracts}
          echoesOf={starId => echoesOf(personal, starId)}
          onGo={goTo}
          onDossier={openDossier}
          onClose={id => setPutAway(current => new Set([...current, id]))}
        />
      )}
    </>
  )

  // The ship. On a wide window it stands in the right column above the compass
  // and the player -- the pieces that say where you are and what you hear --
  // where the card is the piece that yields: the left column has no room left
  // to give at a laptop's height (measured at 1440x900, it ran 59 px past its
  // top). On a phone it is a tool, not a call to act, and goes into the menu
  // sheet.
  const shipPanel = fog && ship && (
    <ShipPanel
      ship={ship}
      busy={flying}
      note={shipNote}
      onToShip={shipPlace(ship) && ship.star.id !== null ? showShip : null}
      onNextRoute={ship.routes.length > 0 ? showNextRoute : null}
      onJump={jump}
      light={economy?.light.balance ?? null}
      onUpgrades={openUpgrades}
      probes={probes}
      onTelescope={telescope ? raiseTelescope : null}
      raised={raised}
    />
  )

  // The telescope raised, over the sky in every layout: what it points at has
  // to be in sight. On a wide window it stands in place of the ship's panel,
  // being an instrument of the ship's: both over a playing player ran 60 px
  // under the search box at 1280x720. Held upright a phone has it in the
  // column; on its side, against the other edge.
  const farPanel = fog && state && raised && telescope && (
    <FarPanel
      className={cn('shrink-0', short && 'absolute right-4 top-15 max-h-[calc(100%-4.75rem)] overflow-y-auto')}
      telescope={telescope}
      probes={probes}
      at={pointedAt(layout, room, state)}
      light={economy?.light.balance ?? null}
      busy={farBusy}
      note={farNote}
      onLook={takeLook}
      onProbe={launchProbe}
      onShow={showReadings}
      onUpgrades={openUpgrades}
      onClose={() => setRaised(false)}
    />
  )

  // The one button the rest of the left column is behind on a phone.
  const menuButton = (
    <Button className="glass pointer-events-auto" aria-expanded={tools} onClick={() => setTools(open => !open)}>
      <span aria-hidden="true">☰</span>
      {t('narrow.menu')}
    </Button>
  )

  const progress = me?.mode && (
    <p className="m-0 font-mono text-2xs tracking-wide text-accent">
      {me.mode === 'explore' ? t('fog.chip', { count: personal.opened.length }) : t('fog.creative')}
    </p>
  )

  const account = <AccountPanel me={me} onSignedIn={adopt} onSignedOut={() => adopt(null)} onCharter={openCharter} onStand={openStand} />

  // The line the column ends with: what is on the screen, which edition of the
  // canon it is, and the language all of it is said in.
  const footing = (
    <div className="flex shrink-0 items-center gap-2">
      <p className="pointer-events-none m-0 font-mono text-xs text-dim">
        {state
          ? t('app.status', { stars: state.stars.toLocaleString(resolved), level: state.level, version: __APP_VERSION__ })
          : t('app.version', { version: __APP_VERSION__ })}
      </p>
      {/* Which edition of the canon this sky is, and the way into what
          changed in it -- the edition beside the version, because both
          answer "which one am I looking at". */}
      <Button
        variant="link"
        className="font-mono text-xs"
        onClick={() => {
          count('changes_opened')
          setChangesOpen(true)
        }}
      >
        {changes?.edition ? t('changes.open', { number: changes.edition.number }) : t('changes.openUnsealed')}
      </Button>
      <LanguagePicker />
    </div>
  )

  // The left column: the observer's instruments, the nearest stars, the
  // account and what goes with it. A column over the sky on a wide window, the
  // content of the menu sheet on a phone -- the same pieces either way.
  //
  // With no sky to show, the pieces that are about it go and the rest stay:
  // someone whose browser cannot draw it can still read that in their own
  // language, sign in, and read the charter or what changed.
  const stack = state ? (
    <>
      {/* Whole at any height: two switches cut in half say nothing, and the
          column around them scrolls when it has to, as the sheet does. */}
      <Instruments
        className={compact ? 'w-full shrink-0' : 'mb-auto shrink-0'}
        value={drawnInstruments}
        onChange={setInstruments}
        locked={
          exploring
            ? { lens: open.eraLens ? false : priceOf('era_lens'), timeMachine: open.timeMachine ? false : priceOf('time_machine') }
            : undefined
        }
        onUnlock={openUpgrades ?? undefined}
      />
      {/* The small sky is dragged on, and a drag there is a flight across
          the sky, not the sheet being put away. */}
      {compact && compass && <div data-base-ui-swipe-ignore>{compass}</div>}
      {!compact && prompts}
      {compact && shipPanel}
      {/* The keyboard's way into the sky, and the one piece here that is not
          optional: without it the canvas has no reachable content at all. It
          is also the only piece that can usefully be shorter, so it is the one
          that gives way: it starts from a couple of names and takes what room
          is left, up to its own length. Grown rather than shrunk, so the
          column is as tall as what it holds and its scroll area can tell when
          that is more than the window. */}
      <NearbyStars
        className={compact ? 'w-full shrink-0' : 'max-h-fit min-h-32 shrink-0 grow basis-0'}
        visible={state.visible}
        onPick={goTo}
        fog={fog}
      />
      {account}
      {me && (
        <ListeningPanel
          className="shrink-0"
          listening={scrobbles}
          onChange={setScrobbles}
          onShowOnSky={showHeard}
          onOpen={openById}
          onHome={flyHome}
          onYourSky={() => setYourSky(true)}
        />
      )}
      <HaloPicker shape={shape} colour={colour} onShape={chooseShape} onColour={chooseColour} />
      <Share capture={captureRef} artistId={picked?.artistId ?? null} />
    </>
  ) : skyless ? (
    <div className="mt-auto">{account}</div>
  ) : null

  return (
    <main ref={mainRef} className="relative h-full overflow-hidden">
      {me && me.mode === null && !modeLater && <ModeChoice overview={overview} onChosen={setMe} onLater={() => setModeLater(true)} />}
      {asksForHome(me) && !expeditionLater && <HomePortChoice onBegun={onBegun} onLater={() => setExpeditionLater(true)} />}

      <Sky
        onState={onState}
        onPick={onPick}
        target={target}
        initial={opened.view}
        marked={picked && { x: picked.x, y: picked.y, shape, colour }}
        onCapture={onCapture}
        instruments={drawnInstruments}
        route={routeLine}
        gathering={gatheringPoints}
        labels={labels}
        fog={fog}
        ship={shipOnSky}
        reticle={reticle}
        onOverview={onOverview}
        onFailed={onSkyFailed}
      />

      <header ref={headerRef} className="pointer-events-none absolute left-4 top-4 flex items-center gap-3 wide:left-6 wide:top-5">
        <img className="size-9" src="/mark.svg" alt="" />
        {/* The mark alone on a phone, where the search box needs the rest of
            the line: the name is still read out, and the count of opened
            stars is at the head of the menu sheet. */}
        <div className="compact:sr-only">
          <h1 className="m-0 text-lg font-semibold tracking-wide text-text">lyrid</h1>
          <p className="m-0 text-xs text-dim">{t('app.tagline')}</p>
          {progress && <div className="mt-0.5">{progress}</div>}
        </div>
        {/* On a phone on its side the button stands beside the mark: the
            column under it is the player's, and a video 200 px tall leaves
            no corner below it for a button on a window 390 px tall. */}
        {stack && short && menuButton}
      </header>

      <Search onPick={goTo} onDossier={openDossier} />

      {/* The column of what is playing and what is marked: the card, the
          route, the compass and the player. One column with a ceiling, for
          the reason the left stack has one -- pieces that grow must push each
          other rather than land on each other -- and the card is the piece
          that yields, scrolling inside itself.

          On a phone held upright it is the same column, across the window and
          hanging from the search box instead of standing on the bottom edge:
          the player first, then what is marked and the route. On a phone on
          its side it hangs down the left from under the mark, the player
          first again, with what the expedition asks next under what is
          marked. The same elements moved by classes rather than a second
          arrangement, so a phone turned over does not get a new player --
          which would start its song again. */}
      <div
        ref={columnRef}
        className="pointer-events-none absolute inset-x-4 top-15 flex flex-col items-end gap-2 short:right-auto short:bottom-4 short:w-(--side) short:items-start wide:inset-x-auto wide:bottom-4 wide:right-6 wide:top-20 wide:justify-end [&>*]:pointer-events-auto"
      >
        {picked && !compact && card(picked, false)}
        {/* What is marked and what is asked: a box of its own only on a short
            window, where it is what scrolls once the player has taken its
            height -- the player above it stays in view, as YouTube asks.
            Elsewhere it has no box, and its pieces are the column's. */}
        <div className="contents short:flex short:min-h-0 short:max-w-full short:flex-col short:items-start short:gap-2 short:overflow-y-auto short:overscroll-contain">
          {gathering && (
            <GatheringPanel
              className="shrink-0"
              name={gathering.name}
              size={gathering.points.length}
              onBack={gathering.back ? () => gathering.back && openDossier(gathering.back) : null}
              onClear={() => setGathering(null)}
            />
          )}
          {shownStops.length > 0 && (
            <RoutePanel
              className="shrink-0"
              stops={shownStops}
              at={routeAt}
              onGo={goToStop}
              onRemove={index => {
                setRoute(current => removeStop(current, index))
                setRouteAt(null)
              }}
              onClear={() => {
                setRoute([])
                setRouteAt(null)
              }}
            />
          )}
          {layout === 'narrow' && farPanel}
          {short && prompts}
        </div>
        {!compact && (farPanel || shipPanel)}
        {/* The compass and the player side by side on a wide screen, where
            stacking them would leave the card a sliver; one above the other
            where the width is not there. The row hands pointer events back
            to its children only, so the gap above the shorter one is sky. */}
        <div
          ref={dockRef}
          className="pointer-events-none! flex shrink-0 flex-col items-end gap-2 compact:order-first compact:w-full lg:wide:flex-row lg:wide:items-end [&>*]:pointer-events-auto"
        >
          {!compact && compass}
          <Player
            listening={listening}
            here={dark ? null : (region?.radio ?? null)}
            note={listenNote}
            tuning={tuning}
            onRadio={startRadio}
            onSignal={tuneSignal}
            antenna={open.antenna}
            onDark={launched && open.antenna ? tuneDark : null}
            signal={signal}
            onUpgrades={openUpgrades}
            onStep={moveRadio}
            onEnded={onEnded}
            onBroken={onBroken}
            onPlaying={onPlaying}
            onHeard={onHeard}
            onGo={goToStation}
            onDossier={openDossier}
            onStop={stopListening}
          />
        </div>
      </div>

      {short && farPanel}

      {me && scrobbles && (
        <YourSky
          open={yourSky}
          onOpenChange={setYourSky}
          me={me}
          listening={scrobbles}
          onMe={setMe}
          onListening={setScrobbles}
          onHome={flyHome}
          onShowYouth={showYouth}
        />
      )}

      <SkyChanges
        open={changesOpen}
        onOpenChange={setChangesOpen}
        changes={changes}
        onChanges={setChanges}
        onOpen={star => goTo({ artistId: star.id, x: star.x, y: star.y })}
      />

      {comparing && (
        <Suspense fallback={null}>
          <Compare
            a={comparing[0]}
            b={comparing[1]}
            onClose={() => setComparing(null)}
            onOpen={id => {
              setComparing(null)
              openById(id)
            }}
          />
        </Suspense>
      )}

      {upgrading && economy && (
        <Suspense fallback={null}>
          <Upgrades economy={economy} onBought={onBought} onClose={() => setUpgrading(false)} />
        </Suspense>
      )}

      {dossier && (
        <Suspense fallback={null}>
          <Dossier
            key={dossier.kind === 'label' ? `label-${String(dossier.id)}` : `scene-${String(dossier.qid)}`}
            target={dossier}
            overview={overview}
            onClose={() => setDossier(null)}
            onOpenStar={id => {
              setDossier(null)
              openById(id)
            }}
            onOpenDossier={openDossier}
            onShowOnSky={(members: Member[], name: string) => {
              setDossier(null)
              gather(members, name, dossier)
            }}
            onRadio={source => {
              // Closed first: the page stands over the player, and YouTube's
              // player is not to be covered.
              setDossier(null)
              startRadio(source)
            }}
          />
        </Suspense>
      )}

      {stack && !compact && (
        // One stack in the bottom-left, so nothing can land on top of
        // anything else as the pieces grow -- the defect v0.9.1 fixed, and
        // the reason the account panel joins the stack rather than claiming
        // a corner of its own. The top-right is the search box and the card.
        //
        // Bounded to the window, which v0.12 had to add: the stack grew a
        // tall piece and immediately reproduced that same defect in the other
        // direction -- at 1280x720 with the sign-in form open it ran 32 px off
        // the TOP of the screen and took the nearby list's heading with it.
        // Pinning both edges turns "as tall as it likes" into "as tall as
        // there is room for". Pointer events are handed back per child so the
        // full-height box does not swallow drags meant for the sky.
        //
        // The instruments joined the same column in v0.17. They used to sit
        // apart at the top, with the stack held down at `top-72` to leave
        // them room to open -- room that was empty unless they did, about
        // 110 px at 1280x720. The listening lines then took the nearby list
        // below its own heading, and the list spilled its text over the
        // account (measured, not guessed). In one column the instruments sit
        // at the top by `mb-auto`, the empty room goes to the list, and when
        // the time machine opens it pushes rather than overlaps.
        //
        // And when everything in it has been squeezed as far as it stays
        // usable, the column scrolls (v0.31): packed to the bottom edge it
        // ran off the top instead, over the mark, with the list of stars a
        // strip 18 px tall. The list is the piece that gives way, and not past
        // the point of being read. The line's own scroll area, faded at the
        // edge with more past it: a cut-off panel alone does not say there is
        // anything below, and with the bar hidden at rest nothing else does.
        // The last line stays where it is under the scroll: it holds the
        // language, which someone who cannot read the rest has to find.
        <div
          ref={leftRef}
          className="pointer-events-none absolute bottom-4 left-6 top-20 flex flex-col items-start gap-2"
        >
          {/* The inset is room for a focus ring, which a scrolling box would
              cut at its edge. The bar is handed pointer events back: it is
              mounted only while there is something to scroll. */}
          <ScrollArea
            label={t('app.column')}
            fade
            orientation="vertical"
            className="-ml-2 flex-1 [&>[data-orientation]]:pointer-events-auto"
            viewportClassName="overscroll-contain pl-2"
            contentClassName="flex min-h-full flex-col items-start gap-2 [&>*]:pointer-events-auto"
          >
            {stack}
          </ScrollArea>
          <div className="pointer-events-auto shrink-0">{footing}</div>
        </div>
      )}

      {/* The narrow layout's own corner: what the expedition asks next, and
          the one button the rest of the left column is behind. */}
      {stack && narrow && (
        <div ref={leftRef} className="pointer-events-none absolute bottom-4 left-4 flex flex-col items-start gap-2 [&>*]:pointer-events-auto">
          {state && prompts}
          {menuButton}
        </div>
      )}

      {layout !== 'wide' && (
        <>
          {/* The card in a sheet. It shows the last star picked while it
              slides away, rather than emptying the moment it is closed. */}
          <Sheet open={picked !== null} onClose={() => setPicked(null)} label={t('narrow.card')} place={sheetPlace(layout, room)}>
            {shownCard && card(shownCard, true)}
          </Sheet>
          <Sheet open={tools && picked === null} onClose={() => setTools(false)} label={t('narrow.menu')} place={sheetPlace(layout, room)}>
            <div className="flex shrink-0 items-center gap-3 px-4 pt-1">
              <h2 className="m-0 text-sm font-semibold text-text">{t('narrow.menu')}</h2>
              <div className="min-w-0 flex-1">{progress}</div>
              <Button variant="icon" size="icon-sm" onClick={() => setTools(false)} aria-label={t('narrow.close')}>
                ×
              </Button>
            </div>
            <div className="flex min-h-0 flex-col items-start gap-3 overflow-y-auto overscroll-contain p-4 pt-2">
              {stack}
              {footing}
            </div>
          </Sheet>
        </>
      )}
    </main>
  )
}

/** Room left between a panel and the stars framed beside it, in pixels. */
const EDGE = 24

/** The width of the panel that names what the sky is marking: `w-64`. */
const GATHERING_PANEL = 256

/** The height it takes with the gap above it, where it joins a column: measured. */
const GATHERING_ROW = 72

/**
 * Taking the view with you: the link to it, or a picture of it.
 *
 * The address bar already holds the link, but nobody reads an address bar —
 * so the same string is offered as one press. The poster is the frame as
 * drawn, at the resolution it is drawn: what is on screen is what is saved.
 */
function Share({ capture, artistId }: { capture: { current: (() => Promise<Blob | null>) | null }; artistId: number | null }) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState<'link' | 'embed' | null>(null)

  const flash = (what: 'link' | 'embed') => {
    setCopied(what)
    window.setTimeout(() => setCopied(null), 1500)
  }

  const copyLink = () => {
    const url = window.location.href
    void navigator.clipboard.writeText(url).then(
      () => {
        count('view_shared')
        flash('link')
      },
      () => {
        // Clipboard access can be refused outright; the address bar still
        // holds the link, so there is nothing to apologise for.
      }
    )
  }

  const savePoster = () => {
    const take = capture.current
    if (!take) return
    void take().then(blob => {
      if (!blob) return
      count('view_shared')
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = 'lyrid-sky.png'
      link.click()
      // Revoked once the browser has taken the data; leaving it would hold
      // the whole image in memory for the life of the page.
      URL.revokeObjectURL(url)
    })
  }

  // The embed is offered only with a star open. A widget of the whole sky
  // would be a WebGL canvas in someone else's page, which is what the embed
  // deliberately is not.
  const copyEmbed = () => {
    if (artistId === null) return
    const src = `${window.location.origin}/embed/star/${String(artistId)}`
    const code = `<iframe src="${src}" width="320" height="180" style="border:0" loading="lazy" title="lyrid"></iframe>`
    void navigator.clipboard.writeText(code).then(
      () => {
        count('view_shared')
        flash('embed')
      },
      () => {
        // Clipboard access can be refused outright; nothing to apologise for.
      }
    )
  }

  return (
    <div className="flex gap-2">
      <Button size="sm" className="glass" onClick={copyLink}>
        {copied === 'link' ? t('share.linkCopied') : t('share.copyLink')}
      </Button>
      <Button size="sm" className="glass" onClick={savePoster}>
        {t('share.savePoster')}
      </Button>
      {artistId !== null && (
        <Button size="sm" className="glass" onClick={copyEmbed}>
          {copied === 'embed' ? t('share.embedCopied') : t('share.copyEmbed')}
        </Button>
      )}
    </div>
  )
}

/**
 * A remembered choice, or the fallback.
 *
 * Storage can be refused outright — a private window, or a browser told to
 * block site data — and it throws rather than returning null when it is. The
 * value is checked against what the code knows about, so a stale or
 * hand-edited entry cannot put the renderer into a shape it has no branch for.
 */
function remembered<T extends string>(key: string, fallback: T, allowed: readonly T[]): T {
  try {
    const stored = window.localStorage.getItem(key)
    return allowed.includes(stored as T) ? (stored as T) : fallback
  } catch {
    return fallback
  }
}

function remember(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value)
  } catch {
    // Nothing to do and nothing to say: the choice still holds for this visit.
  }
}
