# 38. Every channel of a star, and the ones that stay silent

Date: 2026-12-30

## Status

Accepted. Builds on [ADR 0011](0011-listening-from-the-canon.md) and
[ADR 0037](0037-the-radio-of-a-station.md), whose wait and lists it keeps.

## Context

Nearly half of the canon's channels do not play in an embedded player, and each
costs a listener four seconds of silence. ADR 0037 made the page remember them
until it is closed. The next visit, and every other listener, found all of them
out again.

And a star was silent more often than it had to be. MusicBrainz lists more than
one channel for 1,455 of the 22,475 stars that have any, and the card and the
radio played the first of them in address order, dead or not.

Measured in YouTube's own player on 2026-12-30, on thirty stars with two
channels, each list asked for a second after the one before it:

| | |
| --- | --- |
| The first channel answers | 14 |
| Only the second answers | 7 |
| Neither does | 9 |
| A list answers after three silent ones were asked of the same player | 3 of 3 |
| A list that is there answers, after it is asked for | in 0.5-0.8 s |
| The player says which list it has taken (`getPlaylistId`) | every time |

## Decision

**A star carries every channel it has**, in address order, in every answer that
can be played: `channels`, where there was `uploads` or `youtube_uploads` with one.
The player asks for them in turn, up to three: the uploads without Shorts of each
channel, and then everything of each. The better list of the second channel comes
before the worse one of the first, because a silent first channel is what the
second is there for. Two channels share the four seconds that one had, a second
for each list; a third makes it six.

**A channel is silent when both of its lists were asked for, waited out and
unanswered, and something has played since.** Until something plays the silence
may as well be the connection. A channel that answered with a video that will not
embed is not silent: the next radio picks another of its videos. That one is
passed over for the visit only.

**The browser remembers a silent channel for thirty days**, whoever is signed in,
and passes over it. It is a list of channels with a day beside each, and not of
what anybody wanted to hear. When everything there is to play is on the list, all
of it is tried again.

**An account's page reports it, and three accounts take a channel off the air**
for everyone: the radio, the signals, the count a dossier gives and the card's
button. Only accounts with a confirmed address count, each once per channel, and
a report counts for thirty days. So no one person can mute a star, and a channel
that opens again comes back by itself. The rule is one view in the database,
`silent_channel`, that the card and the radio both read.

The charter names the reports, the export holds them, and deleting the account
deletes them.

## Alternatives considered

**Asking YouTube from the server** which channels embed. ADR 0011 rules out
requests of our own, and the answer would be the server's network's, not the
listener's.

**Counting reports without an account.** It would gather them sooner. Telling one
anonymous visitor from another takes keeping something about each, which is what
the charter says is not done; and without telling them apart one person is as many
as they like.

**A report that a channel plays**, to bring one back sooner. A channel off the air
is not played, so nobody would send it.

## Consequences

- About one star in four of those with several channels, silent until now, plays.
- A dead channel costs a listener its four seconds once a month instead of once a
  visit, and once three people have met it, nobody.
- A stand with one listener takes nothing off the air. The browser's own memory
  is what helps there.
- `getPlaylistId` is not in YouTube's documentation. Without it the player works as
  before and no channel is called silent beside one that plays.
