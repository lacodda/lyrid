# 32. The ship: routes, fuel read from what is new, and the blind jump

Date: 2026-12-01

## Status

Accepted. Builds on [ADR 0026](0026-the-fog-and-progress-across-editions.md)
and [ADR 0028](0028-the-expedition-and-its-contracts.md): the home port is
where the ship is based, and the ship reads the same openings the contracts
do.

## Context

The bank of mechanics asks for three things at once (26-28): a starship whose
flights cost fuel that listening pays for, hyper-routes along the edges of
similarity with a costly jump "into nowhere", and that jump as a gamble - a
bonus sector or fuel lost. The Vision says what the morning looks like: the
scrobbles come in and the ship is refuelled.

Four questions come with it, and the first decides what the ship is.

**What does the ship gate?** Since v0.22 a star opens wherever it is heard: in
the player on the sky, on a radio that walks a nebula, on the signal of the day,
from a scrobble anywhere in the world (ADR 0026). A ship that had to stand at a
star before the player here could open it would make a radio and a scrobble
open what the player could not, and turn the listening tool against the game.

**What is fuel, beside light?** Light is paid per minute of listening, five
times over for what is new (ADR 0019), and the economy of v0.28 spends it -
once it is guarded against forged scrobbles. Fuel that is light by another name
is either spendable early, or a second number that always equals the first.

**Where are the position and the tank kept?** Both are the result of flights
and listening, which already have records.

**What can a forged listen do?** A scrobble can be submitted as current with
any artist on it. Fuel that scrobbles pay is fuel a forger can fill.

## Decision

**The ship is reach, and gates nothing that worked before.** Listening opens a
star wherever it is heard, as before. The ship adds a place to stand and the
ways on from there: its **routes** are the eight strongest neighbours of the
star it stands at, by the similarity the sky on show was laid out from - the
edges the echoes and the sectors are read from - drawn from it on the sky and
pickable however dark they are. It carries a **lamp** that lights the fog
around it as an open star does, so the sky where it comes out can be read; the
lamp opens nothing and charts no region's name. Eight is the drive's reach:
a star of the canon has about forty-nine neighbours on average (6.89 million
edges among 283,062 stars, ADR 0024), the three closest unheard ones are its
echoes, and an
engine (v0.28) is what would lengthen the reach.

**A hop** goes along one route and costs one. **A blind jump** costs four and
comes out at an unheard star none of whose neighbours this person has heard -
a sector they have no thread into - drawn at random from the placed acts. It is
a roll of a fair four-sided die, made on the server: one face misfires (the fuel
is burnt and the ship stays where it was), one is a **bonus sector** (it arrives
and burns nothing), two simply arrive. Risk and reward in one unit keep the
gamble legible; the place itself is what every arrival wins. With no uncharted
sector to be found the jump is refused before anything burns.

**Fuel is what is new; light is how much.** The tank holds twelve and starts
full. Every star first heard adds one - first by every record, so a star heard
years ago is not new however it is heard again, and new only when what first
heard it is listening that counts: a listen paid for while linked, or an
opening here other than the star an expedition was named from. A history read
in and a file refuel nothing, as they pay no light (ADR 0020). Familiar
listening never moves the ship; it gathers light for the economy.

**Nothing about the ship is stored but its flights.** The log of flights is one
table, by MusicBrainz id like every person's record, carried through redirects
with the openings. Where the ship stands is the star the last flight that
arrived came to, or the home port. The fuel is a fold over the moments new
stars were first heard and the flights with what each burnt, from the first
flight on - before it the tank is full whatever was heard - clamped to empty
and full. A flight keeps what it cost under the rule of its day. Flights are
made one at a time per person, holding the profile; new stars heard meanwhile
only raise the fuel and need no waiting for.

**A forged listen can fill the tank, and that is the fog's case.** The tank
holds twelve and buys only one's own movement on a sky that is the same for
everybody: whoever forges is cheating themselves (ADR 0026). The guard against
forgery in v0.28 is about light, which will buy things.

## Consequences

- **Reading the ship costs a pass over the person's ledger**, as reading their
  sky does, from the first flight on: the first moment of every star they have
  heard. It is asked on load, after a star opens here, after a flight and
  every five minutes. Materialising first openings (planned with the echoes)
  would make the sky, the contracts and the ship cheap together.
- **A merge can take a new star back**, when two ids that each refuelled once
  become one. The fold then comes to one less, and never below empty: a flight
  made is a fact, and the tank is not a debt.
- **A star heard late is fuel at the moment it was heard.** A scrobble read a
  quarter of an hour after a flight goes into the fold before the flight; when
  the tank was full then, it overflowed then.
- **A ship whose star leaves the sky on show has no routes and no place**, the
  case of a stand cut to a slice. It can still jump blind, and that is the way
  on.
- **The home port does not move.** The ship is based there and leaves it; the
  expedition's first star stays where the expedition began.
- **The jump's destination is drawn from runs of the canon's keys**, which
  follow the order of the import rather than the map: a cheap draw that does
  not sort the sky, scattered across it, with the end of the keys wrapping to
  the start so no part of them is drawn less.
