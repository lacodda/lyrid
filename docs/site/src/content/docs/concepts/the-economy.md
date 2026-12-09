---
title: The economy
description: What light and research buy in the exploration mode - the ship's upgrades, the lenses - and the contracts that each day hands you.
---

In the [exploration mode](/lyrid/concepts/two-modes/) there are two things to
gather, and they are gathered two different ways:

- **Light** is how much you listen. Every minute of real listening gathers it,
  five times over for something new - [scrobbling](/lyrid/concepts/scrobbling/#light)
  has the rule. Light buys what the **ship** carries.
- **Research** is how well you explore. Every [contract](#contracts-of-the-day)
  you fulfil pays it. Research buys the **lenses**.

Both are spent from **Upgrades**, a button on the [ship's](/lyrid/concepts/the-ship/)
panel, which also shows how much light there is to spend. The economy begins
with the [expedition](/lyrid/concepts/the-expedition/): before it there is no
ship to fit out.

The [creative mode](/lyrid/concepts/two-modes/) has none of this. Every
instrument is open there from the start, and so it is for anyone looking at
the sky without an account.

## What there is to buy

| | Price | What it does |
| --- | --- | --- |
| **Scanner** | 300 light | Reads a star's sound on its card - energy, tempo, mood, from [AcousticBrainz](/lyrid/guides/importing-spectra/). Without it the card says the sound is there to be read. |
| **Engine** | 600 light | Four more [routes](/lyrid/concepts/the-ship/#routes) from every star the ship stands at: twelve instead of eight. |
| **Engine, second stage** | 1,500 light | Four more again: sixteen. After the engine. |
| **Antenna** | 600 light | Picks up the [signal of the day](/lyrid/concepts/listening-to-the-sky/#the-signal-of-the-day), a faint star out in the dark, a new one every day - and the [radio from the dark](/lyrid/concepts/far-instruments/#the-radio-from-the-dark), a random one to be walked to by ear. |
| **Hold** | 400 light | Carries a second contract on the day's board. |
| **Hold, second stage** | 1,200 light | A third. After the hold. |
| **Probe bay** | 500 light | Sends a [probe](/lyrid/concepts/far-instruments/#probes) into the dark: it names a star an hour, eight at most, while you are away. |
| **Probe bay, second stage** | 1,000 light | Keeps two probes out at once. After the bay. |
| **Era lens** | 20 research | Colours the sky by the decade each act began - [the instruments](/lyrid/concepts/observer-instruments/). |
| **Time machine** | 30 research | Shows the sky as it was in any year. |

Each is bought once and stays on board. A purchase keeps the price it was made
at, whatever the catalogue says later.

Light also buys **looks through the [telescope](/lyrid/concepts/far-instruments/#the-telescope)**,
100 light each. Every ship has the telescope; what is paid for is each look, so
there is something to spend light on when the ship is fitted out.

Someone who listens a couple of hours a day, some of it new, gathers two or
three hundred light: the scanner is a day or two away, the whole ship a few
weeks. The expedition's first contract and the first contract of a day buy the
era lens.

## Contracts of the day

Every day the ship is handed contracts: as many as its hold carries - one, two
with the hold, three with its second stage. They are about where the ship is:

- **A sector.** Open three new stars around the star the ship stands at, or
  around one of its routes when that neighbourhood is heard already. Its
  echoes, the dashed rings, are the way, as for the
  [home sector](/lyrid/concepts/the-expedition/#the-first-contract).
- **A station.** Open two new stars of the roster of a label the ship's star
  released on, or of the scene it comes from. The station's
  [dossier](/lyrid/concepts/dossiers/) lists who is on it; the contract opens it.
- **Another sector**, around the next of the routes.

A contract asks only for what is left: around a star you have nearly heard
out, it may ask for one. A sector the expedition's first contract still asks
for is not asked for twice.

Each contract pays **ten research**, and says so. It counts a star opened for
the first time after it was issued, by any record - listening here, a link
followed out, or a listen your linked ListenBrainz brings in later - and before
its day ends.

**A day ends at midnight UTC**, the same moment for everyone, as the sky is the
same sky for everyone. The board says when that is on your own clock. A listen
from your phone that ListenBrainz brings in after midnight still counts for the
day it was played in; a contract not fulfilled by then is simply gone, and the
next day's board is issued whatever it came to. Nothing is taken back.

The board sits in the corner stack under the expedition's first contract, one
contract open at a time: what it asks, its pips, what it pays, and the way to
it.

## Light that cannot have happened

Light can be spent, so it is guarded. Anyone can submit listens to
ListenBrainz that never happened, and from this version on a listen pays
nothing when:

- **another listen began too soon after it.** A listen counts no more minutes
  than passed before the next one: two songs cannot both have played in the same
  three minutes, and a listen followed within half a minute pays nothing;
- **it was sent together with others.** A player submits what it plays one
  listen at a time; an import, a backlog sent in one go and a script do not;
- **the day is full.** One day of listening, in UTC, pays for sixteen hours at
  most.

A listen that pays nothing still lights the stars it names and still counts
towards what is familiar. Listens paid before keep what they were paid.

## What is kept

What you bought and each look through the telescope, at what price and when. The
balances are not kept: light is the light your listens paid, research what your
contracts paid, both less what you bought - counted every time they are asked for. The contracts of the day
are kept as the expedition's are - what each asks, the star and the station it
is about, what it pays, its day, and when it was fulfilled. All of it is in the
[export](/lyrid/reference/accounts/) and goes with the account when you delete
it.

The decision and its reasons are
[ADR 0035](https://github.com/lacodda/lyrid/blob/main/docs/adr/0035-light-guarded-and-what-it-buys.md).
