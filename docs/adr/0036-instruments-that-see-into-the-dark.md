# 36. Instruments that see into the dark, each limited by its own thing

Date: 2026-12-09

## Status

Accepted. Builds on [ADR 0026](0026-the-fog-and-progress-across-editions.md)
(only listening opens a star, and progress names stars by MusicBrainz id),
[ADR 0032](0032-the-ship-and-its-fuel.md) (what is uncharted) and [ADR
0035](0035-light-guarded-and-what-it-buys.md) (light and what it buys).

## Context

The fog hides everything past the light of the stars someone has opened, and
until now the only ways to learn of it were to fly there or to search for a
name already known. The bank of mechanics asks for three instruments that see
further: a telescope that shows the shape of a distant region for light (19),
probes that read a sector while nobody is looking (31), and a faint signal out
of the unexplored that is walked to by ear (18).

Three ways of looking at the same dark could easily be one way three times,
with the cheapest of them the only one anyone uses. And each had a question
of its own:

**What does a telescope cost?** Every item light bought so far is bought once.
A telescope bought once could be pointed at the whole sky in an evening.

**What may a probe give?** If it opened stars, progress would come from waiting,
and the one rule of the fog is that it comes from listening.

**How is a radio signal found by ear?** A browser cannot make an embedded
player sound from a direction, and the signal of the day already says where it
is on the minimap.

## Decision

Each instrument answers a question of its own and is limited by a thing of its
own:

| | It says | It is limited by |
| --- | --- | --- |
| Telescope | *what* is there | light: every look is paid for |
| Probe | *who* is there | time: one star an hour |
| Radio from the dark | *what it sounds like* | the way there |

**None of them opens a star.** Listening does. They say where listening might be
worth it.

### The telescope: a hundred light a look

Every ship has one; there is nothing to buy first. A look shows a field of 120
layout units around the star nearest to where it was pointed:

- the names of the regions written in it, where the map would otherwise say
  *uncharted*;
- its stars half lit: their places and their weight, still grey, and still not to
  be picked;
- its **shape**: the sixty strongest threads between its forty brightest stars,
  by the similarity the sky was laid out from.

No star is named and no name can be read off it: the threads come as
coordinates, without ids.

A price for each look keeps it a choice. It is also the first thing light buys
that does not run out: the ship's upgrades are finished in some weeks, and
someone who goes on listening goes on having something to spend it on. A look
whose middle is within half a field of an earlier one is refused before it is
paid, because it would show little that is new.

A hundred and twenty units were measured on two skies of 100,000 stars, 2,700
and 5,200 units across. A field holds 1,300 stars on the one and 580 on the
other, on the median, and a name is written in more than half of them. Forty
stars and sixty threads were chosen on the whole canon: sixty stars had 236
threads between them, which on the screen is a smear.

### The probe: one star an hour, eight at most

The ship carries a probe bay, bought with light in two stages, for one probe out
at a time and then two. A probe reads the star it was aimed at and then that
star's strongest neighbours, those neither heard nor read by an earlier one,
one an hour. A star it has read has its name beside it on the map and can be
picked and listened to, however dark it is there.

**The list is fixed when it is launched, and nothing runs on the server.** What
a probe has read is its list cut at the hours since launch: the same
way the ship's fuel is a fold over its log. It works while nobody is looking
because looking is what computes it, and a server that was down for an hour
loses nobody an hour.

### The radio from the dark: heard faintly, and walked to

The antenna of ADR 0035 picks up a second thing: a random playable star of a
sector this person has no thread into, and four behind it for when a channel
will not play. The browser plays it at a share of the volume the listener had,
and says two things about where it is: five bars of strength, and one of eight
bearings. It is not on the minimap, its card is not offered and its name is
not shown.

Moving the sky towards it turns it up. At 24 units it is reached: the name
appears, the card opens, and from then on it is a star like any other. The
bars are steps of distance and the bearing is always towards the star, so a
walk by them always ends.

Until it is reached its seconds do not count towards opening it. Thirty
seconds would light a star on the map and give away where it is, and
someone could collect the sky by leaving the radio on. A signal gives way to
another only while it has made no sound and nobody has reached it: a channel
that stops halfway does not take away the walk.

Nothing about it is stored. Which star it was is known to the browser that
asked, and the star opens the ordinary way if it is listened to.

### What is kept

- A **look**: the star it was anchored at, what it cost, and when. Not the place,
  because places belong to a layout, and not the shape, which is read from the
  sky on show.
- A **probe**: the star it was aimed at, the list it set out to read, and when.

Both name stars by MusicBrainz id, follow a merge into a new edition of the
canon as openings do, are in the export, and go with the account.

The shape of a field is the same for everyone and changes only with the
layout, while reading it goes through every star of the field: nine
milliseconds for each look. The server keeps the shapes it has worked out in
memory, so someone with sixty looks waits for a second once and not at every
visit.

## Consequences

- **Light never runs out of uses**, and the price of a look is now what light is
  measured against: an upgrade of 600 is six looks.
- **The telescope and the fog agree in the browser.** The server sends fields,
  threads and read stars; what is half lit and what can be picked is worked out
  where the fog is, beside the rest of its rules.
- **The API tells more than the screen.** The answer for the radio holds the
  name and the place of the star, since the browser has to say when it is
  reached. Someone reading the API around the game cheats only themselves, as
  with the rest of the fog (ADR 0026).
- **YouTube may say who it is.** Its embed shows the channel's name when a video
  starts, and its terms do not allow covering the player. The map keeps the
  secret and the player may not; the walk is still the only way there.
- **A field over a star the canon has lost shows nothing** until the canon
  holds that star again. The look is kept, as openings are.
- **A probe cannot be called back or pointed elsewhere.** It is out for as many
  hours as it has stars to read.
