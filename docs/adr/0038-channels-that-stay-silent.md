# 38. Every channel of a star, and the ones that stay silent

Date: 2026-12-30

## Status

Accepted. Builds on [ADR 0011](0011-listening-from-the-canon.md) and
[ADR 0037](0037-the-radio-of-a-station.md), whose wait and lists it keeps.

## Context

A good share of the canon's channels do not play in an embedded player, and each
costs a listener four seconds of silence. ADR 0037 made the page remember them
until it is closed. The next visit, and every other listener, found all of them
out again.

And a star was silent more often than it had to be. MusicBrainz lists more than
one channel for 1,455 of the 22,475 stars that have any, and the card and the
radio played the first of them in address order, dead or not.

Measured in YouTube's own player on 2026-12-30, on the first two channels of
sixty stars that have several, each asked by itself for its uploads without
Shorts and then for all of them:

| The page is opened | Channels that play |
| --- | --- |
| by a name: `localhost`, a name under it, a machine's name | 94, 95 and 95 of 120 |
| by a number: `127.0.0.1` | 34 of 80 |

**So the address of the page decides as much as the channel does.** The same
lists, in the same browser and minute, play at `localhost` and stay silent at
`127.0.0.1`, without a word from the player. ADR 0037 counted 94 silent of 200
and did not write down where its page was opened; a page at a number would
explain it.

On the pages opened by a name:

| | |
| --- | --- |
| The star's first channel plays | 50 of 60 |
| Only its second does | 8 |
| Neither does | 2 |
| A list that is there answers, after it is asked for | in 0.4-1.2 s |
| The player says which list it plays | no: `getPlaylistId` names the last one asked for |

## Decision

**A star carries every channel it has**, in address order, in every answer that
can be played: `channels`, where there was `uploads` or `youtube_uploads` with one.
The player asks for them in turn, up to three: the uploads without Shorts of each
channel, and then everything of each. The better list of the second channel comes
before the worse one of the first, because a silent first channel is what the
second is there for. Two channels share the four seconds that one had, a second
for each list; a third makes it six.

**A star's channels are silent when all of its lists were waited out, none was
answered, and another star has played since.** Until something plays the silence
may as well be the connection. A star that answered with a video that will not
embed is not silent: the next radio picks another of its videos. That one is
passed over for the visit only.

**A silent channel beside one that plays is not called silent.** Which of the two
plays cannot be told: a list asked for while the last is on its way takes over the
name and not always the sound. To guess would now and then report the channel
that is playing. It costs a second each time the star comes round.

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

**A page opened by a number reports nothing.** Three people on it would take
channels off the air that play for everybody else. Its browser still remembers,
since what it stores belongs to that address, and when music stays silent there
the player says why instead of blaming the channel.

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

- Of the stars with several channels about one in eight, silent until now, plays.
- A stand is worth a name. The guide to deploying one says so.
- A dead channel costs a listener its four seconds once a month instead of once a
  visit, and once three people have met it, nobody.
- A stand with one listener takes nothing off the air. The browser's own memory
  is what helps there.
