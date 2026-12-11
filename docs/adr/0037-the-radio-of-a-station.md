# 37. The radio of a station, and a channel without its Shorts

Date: 2026-12-11

## Status

Accepted. Builds on [ADR 0016](0016-listening-to-the-sky.md), and replaces three
of its numbers: the wait for a silent channel, the run of them that stops a
radio, and the share of the canon's channels that are silent.

## Context

ADR 0016 gave every nebula a radio. A label and a scene gather stars as well, by
who signed them and where they come from, and their dossiers listed sixty names
with no way to hear them but one card at a time.

ADR 0016 also left a trade for later. The uploads playlist a channel is played
from (`UU…`) holds its Shorts, so a radio that plays one of the latest ten
uploads met vertical clips in place of songs. YouTube keeps the same uploads
without them under `UULF…`, which it documents nowhere and which some channels
lack -- and a list that is lacking is silent, exactly as a dead channel is.
Asking for one and then the other looked like waiting twice for every dead
channel.

And the wait itself was counted from the wrong moment. Six seconds ran from when
the player was made, so on a slow line, where the player was seen ready after 3
to 17 s, the radio passed over channel after channel that would have played.

Measured in YouTube's own player on 2026-12-11, on 48 channels drawn from the
canon and on the first forty stations of five queues:

| | |
| --- | --- |
| Channels that answer nothing, embedded | 94 of 200: from 11 of 40 (Sub Pop) to 24 of 40 (London) |
| Of those that answer, without a `UULF…` list | 24 of 106 |
| A live list answers, after the player is ready | in 0.3-1.0 s; 2.3 s on throttled 3G, where the player took 2.8 s |
| A silent list, then the other asked of the same player | answered, 6 of 6 |
| The other asked while the first is still on its way | the first still arrives, and what plays is not disturbed |

The share of dead channels is half as high again as ADR 0016 counted on, and it
showed: the first Motown radio started met eight in a row, the old limit, and
gave up after 51 seconds of silence.

## Decision

**A station's radio has an address of its own under the station:**
`/api/labels/{id}/radio` and `/api/scenes/{qid}/radio`, answering in the shape of
`/api/radio`. A `station` parameter beside `name` and `kind` was the other way,
and it would have made requests expressible that mean nothing -- a nebula with an
id, a label with a kind of genre. The order is the nebula's own weighted shuffle,
over the same stars held in memory; what differs is which of them.

**The dossier says how many of its people are on the air** (`on_air`), counted by
the code that fills the queue, so a button is never offered for a radio with
nothing to play. There is no smallest size, as a style has one: a style too small
for a radio has its genre to offer instead, and a label has nothing wider that is
still the label.

**Starting a station's radio closes its dossier.** The dossier is a dialog over
the sky, and YouTube's terms forbid covering its player. The station's name at
the head of the player opens it again.

**Every player asks for the uploads without Shorts first, and for all of them
when that list is silent** -- the radio, the signals and a card's channel alike,
in one player and one wait. Whichever list arrives is played. If YouTube drops
the undocumented list, everything falls back to the behaviour before this ADR,
one second later.

**The wait is counted from the player being ready, and is four seconds**: 1.2 for
the first list, 2.8 for the second. How long the player took to load says how
slow the line is, so the wait is four times that where it comes to more, up to
fifteen seconds. The player has a limit of its own, half a minute, and passing it
is said as a player that did not load: nothing is skipped, and it plays if it is
ready later.

**A radio gives up after twelve silent stars in a row**, or once each of its stars
has been tried, where there are fewer. A star found silent is passed over for the
rest of the visit, but only after another has played since: silence before that
may as well be the connection. The signal of the day carries eight stars instead
of five, for the same reason.

## Alternatives considered

**Dropping Shorts by length.** The player knows a video's length only once it is
loaded, a second each, and a Short may run three minutes now -- as long as a
good many songs.

**Two players at once, one list each.** No wait at all, and a second player that
has to be hidden, which YouTube's terms do not allow.

**Having the server find out which channels play.** It would spare the listener
every dead one. It also means requests to YouTube of our own, which ADR 0011
rules out. What listeners' own players have met could be gathered instead; that
is a later version's work.

## Consequences

- A dead channel costs a listener four seconds of silence instead of six, and is
  met at most once in a visit.
- A label whose people have no channels -- Planet E is one -- has a dossier and no
  radio, and says why.
- The radio rests on a playlist prefix that YouTube does not promise. Losing it
  costs the Shorts coming back, not the radio.
