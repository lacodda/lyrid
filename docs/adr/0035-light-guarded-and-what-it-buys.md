# 35. Light guarded against forged listening, and what it buys

Date: 2026-12-07

## Status

Accepted. Builds on [ADR 0019](0019-listening-read-from-listenbrainz.md) (light
is paid when a listen arrives and keeps what it paid), [ADR
0028](0028-the-expedition-and-its-contracts.md) (contracts are read from the
openings, and keep the moment they were fulfilled) and [ADR
0032](0032-the-ship-and-its-fuel.md) (the ship's reach, and an engine to
lengthen it).

## Context

Light has been gathered since v0.17 and bought nothing. v0.29 is the stage
that spends it: the bank of mechanics asks for light as the currency (35),
daily contracts (36), the ship's upgrades - an engine for range, a scanner for
detail, an antenna for radio signals, a hold for cargo (29) - and research as a
second currency for the lenses (44), with a star's spectrum seen through the
scanner (12) and stations handing out tasks (32).

Five questions came with it, and the first had to be answered before light
could buy anything.

**What stops a listen that never happened from paying?** ADR 0019 left it open
until light could be spent. Anyone with a ListenBrainz token can submit
listens; history and files already pay nothing (ADR 0020), so what remains is
listening submitted as current. The only guard was fifteen minutes per listen.

**Where do research points come from?** Light is how much someone listens. A
second currency gathered the same way would be light under another name.

**What does each upgrade do now?** An item bought with light that changes
nothing would be light spent on nothing. The engine had an answer already (ADR
0032: it lengthens the reach). The others did not: the signal of the day
exists, artifacts do not.

**What is a day, for a contract of the day?** The signal of the day turns over
at the listener's midnight, which the browser names.

**Where are the balances kept?**

## Decision

### The guards, on arrival

A listen paid from this version on is paid under three more rules, and every
listen already in the ledger keeps what it paid (ADR 0019: a row pays once,
under the rule of its day):

- **No more minutes than passed before the next listen.** Two songs cannot both
  have played in the same three minutes. The next listen is the next one the
  read or the ledger knows, paid or not; the gap is rounded as a length is, and
  a listen followed within half a minute pays nothing. The last listen of a
  read is bounded by the ledger's next one, or by nothing.
- **A batch pays nothing.** ListenBrainz stamps a listen with the moment it
  received it, and a request that carries several listens stamps them all
  alike. A player submits what it plays one listen at a time; an import, a
  backlog sent at once and a script do not. Listens that share that stamp
  within one read open their stars and pay nothing. The stamp is not stored:
  live reading reaches two days back, so a request's listens arrive in one
  read.
- **A day pays for sixteen hours.** The minutes paid on one UTC day of
  listening stop at 960, the waking day of someone with music on from morning
  to night; the listen that reaches the ceiling pays for what was left.

A listen that pays nothing still opens what it names and still counts towards
what is familiar: the guards are about light, not about the sky. The ledger
keeps the **minutes** each listen was paid for beside its light, because the
ceiling needs them and five light are five familiar minutes or one new one.
The listens already paid were paid for exactly what ADR 0019's rule says, and
are given those minutes.

### Two currencies, from two places

- **Light** is what the ledger paid. It buys the ship's upgrades.
- **Research** is what fulfilled contracts paid. A contract says what it pays
  when it is issued - ten - and pays it at the moment it was fulfilled. The
  expedition's first contract pays it too, including those fulfilled before
  this version. Research buys the lenses.

**Neither balance is stored.** A balance is what was gathered less what the
log of purchases says was spent, as the fuel is a fold over the openings and
the flights. An item is bought once and kept; its row keeps the price it was
paid at. Only a person with a ship - the exploration mode, its expedition begun
- has an economy to spend. Purchases are made one at a time per person, holding
the profile, as flights are.

### What each item does now

| Item | Price | Now |
| --- | --- | --- |
| Scanner | 300 light | the spectrum on a star's card (bank 12) |
| Engine, two stages | 600, 1,500 light | 8 routes from a star, then 12, then 16 |
| Antenna | 600 light | the signal of the day |
| Hold, two stages | 400, 1,200 light | 1 contract on a day's board, then 2, then 3 |
| Era lens | 20 research | the colours of the eras |
| Time machine | 30 research | the sky in a year |

The antenna was first meant to add a bearing to the signal. The player already
flies to the signal's star, so a bearing would add nothing; the antenna instead
picks the signal up, and the far instruments of later stages build on the same
instrument. The hold carries contracts: a contract is the cargo a station hands
over. The lenses are the two the sky has; a geography and a mood lens need data
the tiles do not carry yet.

**The creative mode and visitors keep every instrument open**, as the Vision
says. In the exploration mode the scanner, the antenna and the lenses are
gated in the interface: the spectrum, the signal and the era of each star stay
public on the API, because the fog is not secrecy (ADR 0026) and someone
reading the API around the game is cheating only themselves. What the server
holds it enforces: the routes a hop may take, how many contracts a board
issues, and every purchase.

### The board of the day

A day's board holds as many contracts as the hold carries. It is issued the
first time it is read that day, once per slot by a unique index, and is about
where the ship is:

- the first slot: a **sector** - three new stars around the star the ship stands
  at, or around the first of its routes with something left to open;
- the second: a **station** - two new stars of the roster of a label the ship's
  star released on (most releases first), or of the scene it comes from;
- the third: another sector, around the next route.

A sector the expedition's first contract still asks for is not asked for
twice. The board turns over at **midnight UTC**, the same moment for everyone,
as the sky is one sky for everyone; a day named by the browser could be named
freely, and its contracts farmed. A contract of the day counts what opened
before its day ended, and is looked at for two more days, since the ledger
reads two days back. After that it is final and never read again.

A station is kept by the id its source gives it - Discogs's for a label,
Wikidata's for a scene - as a star is kept by its MusicBrainz id, so a contract
outlives a rebuilt canon.

## Consequences

- **Spending waits for nothing the server does not hold.** The balance is read
  from the ledger and the contracts on every request, settling any contract
  fulfilled since the last look first, so research earned by listening on a
  phone is counted the next time anyone asks.
- **A backlog sent at once pays nothing.** A phone that comes back online and
  submits a flight's worth of listening in one request opens its stars and
  pays no light. That is the price of telling a backlog from a script by the
  one thing ListenBrainz says about both.
- **The day's ceiling is UTC's day.** Someone listening across midnight UTC
  has their listening split between two days' ceilings, which only matters to
  someone near sixteen hours.
- **The ledger grows by a column**, the export with it, and the export gains
  the purchases. The charter names both.
- **An unfulfilled contract of the day costs nothing** but the slot: nothing is
  taken back, and tomorrow's board is issued whatever today's came to.
