---
title: HTTP API
description: What the browser asks the server for — and what it deliberately does not.
---

The API is thin on purpose. **Browsing the sky barely touches it**: the map is
static tile files, so panning and zooming fetch tiles and nothing else — with
one exception, the list of stars in view beside the canvas, which asks
`/api/nearby` once per settled view because the tiles carry no names. Otherwise
these endpoints serve what a click and a search box need.

Every failure answers `{"code": "...", "error": "..."}`: a stable code to
branch on and English to read. [Refusals](/lyrid/reference/refusals/) lists
the codes.

## `GET /health`

Liveness and readiness in one place.

```json
{ "status": "ok", "version": "0.6.0", "database": "ok" }
```

Answers `503` with `"status": "degraded"` when the database is unreachable —
the process is alive but cannot do its job, and the two cases are worth
telling apart.

## `GET /api/search?q=…`

Finds stars by name, and the stations they gather at: labels and places. Terms
shorter than two characters answer three empty lists without querying: one
letter would match a large share of three million artists. What
`?q=detroit` answers on the stand's slice, each list cut to its first entries:

```json
{
  "stars": [
    { "id": 20134, "mbid": "2d1c686d-3546-4b03-9c6c-e376bb9c9583", "name": "Detroit Emeralds", "comment": null, "x": 43.61, "y": -53.48 },
    { "id": 242839, "mbid": "4ddc78bb-bf16-470c-8115-48709bedebbd", "name": "Mitch Ryder & The Detroit Wheels", "comment": null, "x": 51.98, "y": 128.04 }
  ],
  "labels": [{ "id": 20459, "name": "Detroit Underground", "artists": 27 }],
  "scenes": [{ "qid": 12439, "name": "Detroit", "artists": 209 }]
}
```

Three lists rather than one ranked mixture: a label called "Motown" and an act
called "Motown Sound" are different kinds of answer. Labels are those with a
roster on this sky, places those somebody on this sky comes from; `artists` is
how many stars each stands for. Each list leads with an exact name, then by
that count; the search box shows first the list that holds the exact name
typed.

Two decisions worth knowing, both of them corrections to an obvious first
attempt:

**Matching is by substring, not by prefix.** A prefix search for `beatles`
finds a band called "Beatless" and misses The Beatles entirely, because their
name starts with an article.

**Ranking puts listeners above where the match falls.** An exact name wins
first; after that the artist most people listen to leads. Otherwise
`beatles` still leads with "Beatless" — the word does start its name — and
`nirvana` leads with a sitar ensemble.

Only artists that **have a position** are returned: a result the map cannot
fly to is a dead end. MusicBrainz's special purpose artists - Various Artists,
`[unknown]` and the rest of its documented set - are never returned: they are
credits, not acts. `mbid` is what a person's progress names a star by, since
`id` changes when the canon is built again.

## `GET /api/nearby?min_x=…&min_y=…&max_x=…&max_y=…`

The named stars inside a rectangle of the layout, most listened first, twelve
at most. All four bounds are required: defaulting a missing edge to zero would
answer a rectangle nobody asked about, and the answer would look plausible.

```json
[
  { "id": 54, "name": "Nirvana", "comment": "1980s–1990s US grunge band", "x": -31.2, "y": 187.1 },
  { "id": 12389, "name": "Red Hot Chili Peppers", "comment": null, "x": -52.8, "y": -71.3 }
]
```

This exists so the sky can be **read by a keyboard and by a screen reader**. A
WebGL canvas is one element with no children: to anything that is not a pointer
aimed at a few pixels of light, it is a blank rectangle. The SPA draws the
answer to this as a list beside the canvas, and that list is the only reachable
path to a star for a reader who is not using a mouse.

It is a question the server has to answer rather than the client. The tiles the
canvas draws from carry ids and positions but **no names**, and at a wide zoom
they are a thinned sample rather than everything in view — so a list built in
the browser would be the stars that happened to survive thinning, named by one
request each.

Two details of the ordering:

**By listeners, not by distance from the middle.** A reader asking what they
are looking at wants the names worth knowing in this patch of sky; the star
nearest the exact centre of an arbitrary pan is nobody in particular.

**Bounds given the wrong way round are normalised, not answered empty.**
`BETWEEN 5 AND -5` matches nothing in Postgres, so a viewport sent backwards
would report an empty patch of sky — which reads as "no stars here" rather
than as "you asked wrongly".

Positions belong to a layout, and this reads the newest one, the same way the
card's own position query does.

## `GET /api/artists/{id}`

Everything a card shows. This is where the import pipelines meet — the name
and years from MusicBrainz, the lead paragraphs from Wikipedia, origin and
influence from Wikidata, the genres from Discogs with a release count behind
each, the spectrum from AcousticBrainz, the neighbours from co-listening.

```json
{
  "id": 54,
  "mbid": "5b11f4ce-a62d-471e-81fc-a69a8278c7da",
  "name": "Nirvana",
  "comment": "1980s–1990s US grunge band",
  "kind": "Group",
  "area": "United States",
  "begin_year": 1987,
  "end_year": 1994,
  "position": { "x": -31.2, "y": 187.1, "brightness": 0.93 },
  "listeners": 26150,
  "genres": [
    { "name": "Rock", "is_style": false, "releases": 314 },
    { "name": "Grunge", "is_style": true, "releases": 303 }
  ],
  "spectrum": {
    "recordings": 62,
    "bpm": 121.4,
    "bands": [
      { "name": "tempo", "rank": 0.55 },
      { "name": "energy", "rank": 0.83 },
      { "name": "mood", "rank": 0.61 },
      { "name": "danceable", "rank": 0.42 },
      { "name": "sound", "rank": 0.38 },
      { "name": "voice", "rank": 0.79 }
    ]
  },
  "similar": [
    {
      "id": 12389,
      "name": "Red Hot Chili Peppers",
      "score": 0.0141,
      "why": { "genres": ["Alternative Rock", "Rock"], "co_listening": 0.0141, "influence": null }
    }
  ],
  "origin": {
    "place": "Aberdeen",
    "qid": 233808,
    "country": "United States",
    "is_birth": false,
    "inception_year": 1987
  },
  "labels": [
    { "id": 821, "name": "Geffen Records", "releases": 1269, "first_year": 1991, "last_year": 2025 },
    { "id": 86487, "name": "DGC", "releases": 1207, "first_year": 1991, "last_year": 2026 }
  ],
  "influenced_by": [{ "id": 1419, "name": "Black Sabbath", "score": 6.44 }],
  "influenced": [{ "id": 12068, "name": "Nickelback", "score": 11.05 }],
  "prose": {
    "extract": "Nirvana was an American rock band formed in Aberdeen, Washington, in 1987.…",
    "source_title": "Nirvana (band)",
    "source_url": "https://en.wikipedia.org/wiki/Nirvana_(band)",
    "licence": "CC BY-SA 4.0"
  },
  "releases": [{ "name": "Bleach", "primary_type": "Album", "year": 1989 }],
  "listen": [
    { "service": "YouTube", "url": "https://www.youtube.com/channel/UCzGrGrvf9g8CVVzh_LvGf-g" },
    { "service": "Spotify", "url": "https://open.spotify.com/artist/6olE6TJLqED3rqDCT0FyPh" },
    { "service": "Bandcamp", "url": "https://nirvana.bandcamp.com/" }
  ],
  "channels": ["UUzGrGrvf9g8CVVzh_LvGf-g"],
  "radio": { "name": "Rock", "kind": "genre" }
}
```

`spectrum` is `null` for a star AcousticBrainz never measured on at least three
recordings — most of them. Each band's `rank` is the star's place among every
measured star, from 0 (below all of them) to 1 (above all of them), not the
number a model gave; `bpm` is the one figure carried as itself, because beats
per minute mean something on their own. The bands arrive in the order a card
draws them, every one measured on the same `recordings`.

`404` for an unknown id; a non-numeric id is a `400` from routing and never
reaches the database.

`labels` are the Discogs labels the artist released on — stations, each with a
dossier — most releases first, with the years of the first and last release on
each. `origin.qid` is the place's Wikidata item, which is also the scene whose
dossier the place opens.

### Why a neighbour is one

Each entry in `similar` carries `why`: the reasons the canon gives for the edge,
computed by the same code as [`/api/compare`](#get-apicomparea-b), so a card and
a comparison never explain one pair two ways.

| Field | Meaning |
| --- | --- |
| `genres` | Styles, then genres, that **both** carry — each at least a tenth of *each* discography. Three at most, most shared first |
| `co_listening` | The edge's score, when the two are listened to together |
| `influence` | `shaped_by` (the neighbour shaped this artist), `went_on_to_shape`, `mutual`, or `null` |

The tenth is a floor measured against a wrong answer: counted by releases,
Marvin Gaye and Nirvana came out as "both Electronic, Stage & Screen, Electro"
— one remix and one soundtrack each. A shared genre has to be part of what both
artists are.

## `GET /api/labels/{id}`

A label as a page: its description, its history year by year, its roster, where
the roster sits on the sky, and where to go next. `id` is Discogs's own.

```json
{
  "id": 1,
  "name": "Planet E",
  "discogs_url": "https://www.discogs.com/label/1",
  "profile": [[{ "text": "Carl Craig's classic techno label founded in 1991." }]],
  "parent": null,
  "sublabels": [{ "id": 153760, "name": "Guilty Pleasures", "artists": 3 }],
  "chronology": [{ "year": 1991, "count": 4 }, { "year": 1992, "count": 11 }],
  "roster": {
    "size": 40,
    "listed": [{ "id": 15390, "name": "Carl Craig", "releases": 65, "first_year": 1997, "last_year": 2025 }],
    "map": [[15390, -67.9, -215.6, 0.09]]
  },
  "on_air": 0,
  "sound": [{ "name": "Techno", "is_style": true, "artists": 17 }],
  "scenes": [{ "qid": 12439, "name": "Detroit", "artists": 5 }]
}
```

(Lists cut to one entry each; the stand's slice answers these numbers.)

- **`profile`** is paragraphs of segments. A segment is words and at most one
  thing they lead to: `star` (an artist the canon links to that Discogs id, on
  this sky), `label` (a label with a dossier here), or `url` — only ever `http`
  or `https`, since the text is upstream's and `javascript:` in a link is how
  upstream text runs code.
- **`chronology`** counts the label's official releases per year — all of them,
  not only the canon's, because it is the label's history.
- **`roster.listed`** is the first sixty by releases on the label; **`roster.map`**
  is `[id, x, y, brightness]` for every placed member, brightness as the sky
  draws it (the square root of listeners over the brightest star's). `size`
  counts every placed member.
- **`on_air`** is how many of them have a channel to play: what
  [the label's radio](#get-apilabelsidradioseed-and-get-apiscenesqidradioseed)
  plays from, and 0 where there is none to offer.
- **`sound`** is the roster's main styles — the same "main" the sky's names and
  the radio read — or its main genres when it has no styles; **`scenes`** is
  where the roster comes from.
- Names drop the number Discogs adds to tell namesakes apart: "Antidote (4)" is
  "Antidote", and the id is the address.

`404` for a label the canon does not hold.

## `GET /api/scenes/{qid}`

A place as a page: everyone on the sky who comes from it. `qid` is the Wikidata
item without its `Q`.

```json
{
  "qid": 18125,
  "name": "Manchester",
  "wikidata_url": "https://www.wikidata.org/wiki/Q18125",
  "formed": 98,
  "born": 45,
  "chronology": [{ "year": 1858, "count": 1 }],
  "roster": {
    "size": 143,
    "listed": [{ "id": 12651, "name": "The Hollies", "born": false, "begin_year": 1963, "end_year": null }],
    "map": [[12651, 6.8, 1.9, 0.79]]
  },
  "on_air": 22,
  "sound": [{ "name": "Indie Rock", "is_style": true, "artists": 21 }],
  "labels": [{ "id": 26126, "name": "EMI", "artists": 37 }]
}
```

A group's place is where it formed (Wikidata P740), a person's where they were
born (P19); `formed` and `born` count the two apart, and each member says which.
The roster is ordered by brightness — a place has no weight of its own to rank
people by. `chronology` counts members by the year they began: formation for a
group, birth for a person, as MusicBrainz dates them. `labels` are the labels
the scene's people released on, by how many of them did. `on_air` is how many have
a channel to play, as on a label.

`404` for a place nobody on this sky comes from.

## `GET /api/compare?a=…&b=…`

Two stars side by side: what joins them, their genres as shares of each one's
own discography, and the stars both are listened alongside.

```json
{
  "why": { "genres": ["Soul", "Rhythm & Blues", "Funk / Soul"], "co_listening": 0.388, "influence": null },
  "genre_mix": [
    { "name": "Funk / Soul", "is_style": false, "a": 0.811, "b": 0.832 },
    { "name": "Pop", "is_style": false, "a": 0.073, "b": 0.098 }
  ],
  "shared_neighbours": [{ "id": 12783, "name": "Four Tops", "score": 0.272 }]
}
```

**Shares, not counts**: a prolific act and a sparse one are compared by what
their work is, not by how much of it there is. Genres and styles are shared out
separately — Discogs tags a release with both, and summing across the two would
count one record twice. Up to six genre lines and eight style lines, the ones
that matter most to either star; a line one star is all about and the other has
none of is kept, because that difference is what a comparison is for.

A shared neighbour's `score` is the weaker of its two edges. `404` when either
star is unknown; `400` for a star compared with itself.

## `GET /api/stars?ids=…`

Several stars by id — up to 50, the same bound a route in the address has —
with their places, in the order asked:

```json
[
  { "id": 962, "mbid": "afdb7919-059d-43c1-b668-ba1d265e7e42", "name": "Marvin Gaye", "comment": null, "x": -5.50, "y": 7.09 },
  { "id": 132, "mbid": "d8df96ae-8fcf-4997-b3e6-e5d1aaf0f69e", "name": "The Temptations", "comment": "Motown soul vocal group", "x": -2.43, "y": 15.49 }
]
```

The order is kept because a route's order is its meaning. An id the canon does
not know is left out rather than failing the rest; a list with anything that is
not a positive id is a `400` whole — one garbled stop is a garbled address, not
a shorter route.

## `GET /api/region?min_x=…&min_y=…&max_x=…&max_y=…`

What a patch of sky is: the commonest **main** style and genre among the 300
most listened stars in the rectangle. The compass asks it about the middle half
of the view.

```json
{ "style": "House", "genre": "Electronic", "radio": { "name": "House", "kind": "style" } }
```

Answered by the stars, not by the names written on the map: in the dense core a
dozen name anchors sit within a few units of each other, and "the nearest name"
there is a coin toss. Same rectangle rules as `/api/nearby`.

`radio` is what listening here plays: the style when its radio has at least
eight stars to play, else the genre, `null` over sky with no channels in it —
the same rule a card's `radio` follows.

## `GET /api/radio?name=…&kind=…&seed=…`

The radio of a nebula: its stars with an embeddable channel, in the order to
play them, fifty at most.

```json
{
  "name": "Soul",
  "kind": "style",
  "stations": [
    { "id": 46, "mbid": "6a1f2f9e-1c1b-4d2e-9d57-1a2b3c4d5e6f", "name": "Dusty Springfield", "x": 1.07, "y": 3.66, "channels": ["UUBVqdwqJHO5fSQskJb8BljA"] },
    { "id": 132, "mbid": "7b2a3f0e-2d2c-4e3f-8e68-2b3c4d5e6f70", "name": "The Temptations", "x": -2.43, "y": 15.49, "channels": ["UUee8VNCWfOCYccbFhDM8B_A"] }
  ]
}
```

`mbid` is what a person's progress names the star by, since `id` changes with
the canon. `kind` is `genre` or `style` — "Rock" the genre and "Rock" the style are
different nebulae. A member is a star whose **main** genre or style this is: the
one most of its releases carry, the same "main" the names on the sky are built
from, so the radio of a name plays the stars written under it.

The order is a weighted shuffle: each star is drawn with the odds of its
brightness as the sky draws it, with a floor so the faint ones still play.
`seed` makes it repeatable — the same seed, the same order — and the client
draws a new one per radio and per refill. An unknown name is a `404`; a known
nebula with no channels is `200` with no stations.

The playable stars — about ten thousand, on the slice and on the full canon
alike — are read once per layout into memory and filtered per request, so this
answers in milliseconds; see
[ADR 0016](https://github.com/lacodda/lyrid/blob/main/docs/adr/0016-listening-to-the-sky.md).

## `GET /api/labels/{id}/radio?seed=…` and `GET /api/scenes/{qid}/radio?seed=…`

The radio of a station: its roster's stars with a channel, in the order to play
them, fifty at most. The same answer as a nebula's, with `kind` saying `label` or
`scene` and `name` the one the dossier is headed with.

```json
{
  "name": "Motown",
  "kind": "label",
  "stations": [
    { "id": 29, "mbid": "1ee18fb3-18a6-4c7f-8ba0-bc41cdd0462e", "name": "Stevie Wonder", "x": -5.64, "y": 11.19, "channels": ["UUGD7CfG3JgZF52QpIRivV1Q"] }
  ]
}
```

The whole roster is on the air, not only the sixty names a dossier lists, whatever
anybody's main style is. The order is the same weighted shuffle. `404` for a
station the canon does not hold, with the dossier's own refusal; a known one with
no channels is `200` with no stations - the case `on_air` tells ahead of time.
See [ADR 0037](https://github.com/lacodda/lyrid/blob/main/docs/adr/0037-the-radio-of-a-station.md).

## `GET /api/signal?day=YYYY-MM-DD`

The signal of the day: a faint star with a channel, the same for everyone on the
same day, with the next seven behind it.

```json
{
  "day": "2026-09-25",
  "stars": [
    { "id": 148926, "name": "The Wolf Banes", "x": 275.36, "y": -164.58, "channels": ["UU…"] }
  ]
}
```

**Faint** means outside the 8,000 brightest stars — the ones the two widest
levels of the tile pyramid draw — so the signal is a star that only shows once
the view has closed in. `day` is the listener's own calendar date, so the signal
turns over at their midnight; anything but a real date written `YYYY-MM-DD` is a
`400`. The first star is the day's signal; the others are the fallback, in the
same order for everyone, for when a channel will not play — nearly half will
not, embedded. `stars` is empty when nothing on this sky is both faint and
playable.

**`position` comes from the newest layout.** An older one would place the star
somewhere the map does not draw it. `brightness` there is the number the tiles
carry for the star, 0..1: the square root of its listeners over the brightest
star's.

**`listeners` is how many people listen to the artist** — people with it among
the thousand artists they have played most, as ListenBrainz's statistics dump
counts them ([ADR 0024](https://github.com/lacodda/lyrid/blob/main/docs/adr/0024-the-sky-from-the-people-who-listen.md)). It is there for an artist the sky does not
place, too; `null` means nobody does.

`genres` are ordered by their release count, which is what makes a genre a
claim rather than a label: "Rock 314" says more than "Rock".

`similar` reads both columns of `artist_similarity`, since a pair is stored
once, and only the metric the newest layout was drawn from: an edge is keyed by
`(metric_id, source_id, target_id)`, so joining without one would list the same
neighbour once per metric — on scores that are not comparable across metrics
anyway — and the layout's metric is the one whose neighbours sit near the star
on the map being shown. The influence lists lead with the artists most people
listen to.

**`prose` is never served without its attribution.** The extract and the
credit are one row in the database and one object here, so no response can
carry the words alone. Wikipedia leads arrive under CC BY-SA, and the licence
travels with them to the client, which renders both together or neither
([ADR 0007](https://github.com/lacodda/lyrid/blob/main/docs/adr/0007-prose-parsed-from-wikitext.md)).

`origin` answers a different question from `area`: Wikidata records a city,
MusicBrainz a country. `is_birth` says which claim it is — a person's
birthplace or a group's place of formation — because "born in Seattle" and
"formed in Seattle" are not the same statement. `inception_year` sits beside
MusicBrainz's `begin_year` rather than replacing it: the two can disagree, and
a curated value is not silently overwritten by a crowdsourced one.

`influenced_by` and `influenced` are separate lists because influence is
directed. Merging them would assert a symmetry Wikidata never claimed.

`releases` are ordered albums first and then oldest first, which approximates
"the records this artist is known for" from the only fields the canon holds.
Newest-first looks obvious and is wrong: the Beatles carry 696 release groups
typed `Album`, nearly all reissues, so the newest dozen are recent repackagings
and the famous records are nowhere. The honest limit is that MusicBrainz marks
a live album or a compilation through *secondary* types, which the import does
not read yet, so concert recordings typed `Album` still appear among the studio
records.

Most artists have neither prose nor influence links: in a canon of three
million, an encyclopaedia article is the exception. Those fields are `null` or
empty rather than absent, and the card hides the block.

**`listen` comes from the canon, not from a streaming API.** MusicBrainz
records where an artist can be found, and those relationships are already
imported — so building this card sends no request to Spotify or Deezer, which
is what [ADR 0002](https://github.com/lacodda/lyrid/blob/main/docs/adr/0002-universe-from-open-dumps.md)
requires of the critical path. The honest consequence is on the card: these
are **artist pages, not tracks**, because MusicBrainz relates an artist to a
service and not a recording to one — only 29 of its 15,944 YouTube links point
at a video. A per-track preview would need an API call per star; the reasoning
and what would change that is in
[ADR 0011](https://github.com/lacodda/lyrid/blob/main/docs/adr/0011-listening-from-the-canon.md).

The service name is read from the URL rather than passed through from
MusicBrainz's own vocabulary ("free streaming", "purchase for download"),
because a listener thinks in services. Matching is on the registrable domain
name: Bandcamp gives every artist a subdomain (10,006 in the canon) and the
shops run national domains, so `music.amazon.co.uk` and `music.amazon.com` are
one shop. A host the list does not know keeps MusicBrainz's word for it. The
list is capped at eight: a median artist has four of these, 90% have nine or
fewer, and the tail reaches 53.

**`radio` is the nebula this star's radio plays**, decided here rather than
read off `genres` by the client, which is cut to eight: the star's main style
when that radio has at least eight stars to play, else its main genre, `null`
when neither has a channel.

**`channels` are playlist ids, not channel URLs.** Every channel has an
implicit "uploads" playlist whose id is the channel id with `UC` swapped for
`UU`, and that playlist embeds in the standard player — so the card can play an
artist's own channel without the YouTube Data API. Only the `/channel/UC…` link
form carries the id; `/user/…` and `/@handle` name a channel without giving it,
and resolving those needs the very API this avoids. Measured: **10,155 of
15,944 channels** are the embeddable form, and 49,090 of 100,000 placed artists
in the slice have somewhere to listen at all. They are all of an artist's YouTube
links that carry an id, in address order, without the ones
[listeners found silent](#post-apimesilent-channels), and the list is empty when
there is nothing to play. The radio uses the same rule, so a star the radio plays
is one its card can play.

Measured on the full canon: of the **206,636 artists with a place in the sky**,
**77,616 (38%) carry Wikidata facts** and **55,738 (27%) carry prose**. The
`score` on an influence is the neighbour's graph weight, which is why the
better-known names lead the list — it is not a strength of influence, which
Wikidata does not record.

## `GET /api/me/sky`

Needs a session. The stars that are this person's, in the sky being shown now, for [the fog](/lyrid/concepts/the-fog/). Arrays and not objects, because a long history is tens of thousands of stars and the field names would be most of the answer.

```json
{
  "opened": [[12153, 21.26, 153.43, 0.58, 1978, "Joy Division", "2026-11-05T10:00:00Z"]],
  "echoes": [[846, -62.46, 171.0, "New Order", [12153]]]
}
```

An entry of `opened` is `[id, x, y, brightness, year, name, opened_at]`, where `opened_at` is the earliest moment any record has of the star. An entry of `echoes` is `[id, x, y, name, of]`, where `of` lists the open stars that reflect it. Each open star reflects at most three.

## `GET /api/me/expedition`

Needs a session. The [expedition](/lyrid/concepts/the-expedition/): the home port it set out from, and the contracts worth showing with their progress - the expedition's first, and the contracts of today and the two days before. The first read of a day issues that day's board for a person with a ship (see [the economy](/lyrid/concepts/the-economy/#contracts-of-the-day)).

```json
{
  "home": {
    "mbid": "afdb7919-059d-43c1-b668-ba1d265e7e42",
    "id": 962, "name": "Marvin Gaye", "x": -5.5, "y": 7.09,
    "channels": ["UU…"]
  },
  "today": "2026-12-07",
  "contracts": [
    {
      "id": 1,
      "kind": "home_sector",
      "star": { "mbid": "afdb7919-059d-43c1-b668-ba1d265e7e42", "id": 962, "name": "Marvin Gaye", "x": -5.5, "y": 7.09 },
      "station": null,
      "goal": 3,
      "progress": 1,
      "reward": 10,
      "day": null,
      "due_at": null,
      "issued_at": "2026-11-10T10:00:00Z",
      "done_at": null
    },
    {
      "id": 7,
      "kind": "station",
      "star": { "mbid": "afdb7919-059d-43c1-b668-ba1d265e7e42", "id": 962, "name": "Marvin Gaye", "x": -5.5, "y": 7.09 },
      "station": { "kind": "label", "id": 3500, "name": "Motown" },
      "goal": 2,
      "progress": 0,
      "reward": 10,
      "day": "2026-12-07",
      "due_at": "2026-12-08T00:00:00Z",
      "issued_at": "2026-12-07T09:12:40Z",
      "done_at": null
    }
  ]
}
```

`home` is `null` until the expedition has begun. A star is always named by its MusicBrainz id; `id`, `name`, `x` and `y` are `null` when the sky on show does not hold it. `uploads` is the playlist the player lands on, as on the [card](#get-apiartistsid), or `null`. `today` is the day the board is on, in UTC. `kind` is `home_sector` (the expedition's first), `sector` (a contract of the day about a star's neighbourhood) or `station` (one about a station's roster; `station` names the label by its Discogs id or the scene by its Wikidata place number, and `star` is the star whose station it is). `progress` counts the stars of the contract's sector or roster first opened at or after `issued_at`, by any record, up to `goal` - and for a contract of the day, before `due_at`, the next midnight UTC after its `day`. It is worked out from the openings on every request and never stored. `done_at` is the moment of the opening that reached the goal, written down the first time it is seen, and stays once written. `reward` is the research it pays once fulfilled.

## `PUT /api/me/expedition`

Needs a session. Sets out from an artist someone loves: `{"mbid": "…"}`. The star becomes the home port and is opened as `named`, and the first contract is issued: open three new stars of the home sector, or as many as it still has unopened when that is fewer. Answers with the whole expedition, as `GET` does. An id the canon has merged lands on the star it became.

Refused with `400` when the artist is not a star on this sky (or is one of MusicBrainz's special purpose artists), and with `409` when the profile is not in the exploration mode or the expedition has already begun - it begins once.

## `GET /api/me/ship`

Needs a session. The [ship](/lyrid/concepts/the-ship/): the star it stands at, the fuel in the tank, what each way of flying burns, the routes from where it stands, and the last flight.

```json
{
  "star": { "mbid": "afdb7919-059d-43c1-b668-ba1d265e7e42", "id": 962, "name": "Marvin Gaye", "x": -5.5, "y": 7.09 },
  "fuel": 9,
  "tank": 12,
  "costs": { "hop": 1, "blind": 4 },
  "reach": 8,
  "routes": [{ "id": 1131, "mbid": "…", "x": 48.2, "y": -20.7 }],
  "last": { "kind": "hop", "outcome": "arrived", "from": "…", "to": "afdb7919-059d-43c1-b668-ba1d265e7e42", "cost": 1, "at": "2026-12-01T10:00:00Z" }
}
```

`star` is named as the expedition names a star: `id`, `name`, `x` and `y` are `null` when the sky on show does not hold it, and then `routes` is empty. The routes are the `reach` strongest neighbours of that star by the similarity the sky was laid out from, without MusicBrainz's special purpose artists, strongest first; `reach` is eight, and four more for each stage of the engine. `fuel` is worked out on every request from the moments new stars were first heard and the log of flights, and never stored. `last` is `null` before the first flight. Refused with `409` (`no_ship`) when the profile is not in the exploration mode or its expedition has not begun.

## `POST /api/me/ship/flights`

Needs a session. Flies the ship: `{"kind": "hop", "to": "…"}` along a route to the star with that MusicBrainz id, or `{"kind": "blind"}` for a blind jump. Answers with the flight that was made and the ship as it stands after it:

```json
{
  "flight": { "kind": "blind", "outcome": "lost", "from": "…", "to": null, "cost": 4, "at": "2026-12-01T10:05:00Z" },
  "ship": { "star": { "…": "…" }, "fuel": 5, "tank": 12, "costs": { "hop": 1, "blind": 4 }, "routes": [], "last": { "…": "…" } }
}
```

A hop always arrives and burns `costs.hop`. A blind jump comes out at an unheard star none of whose neighbours this person has heard; its `outcome` is `lost` one time in four (`to` is `null`, the ship stays, `costs.blind` is burnt), `bonus` one time in four (it arrives and burns nothing), and `arrived` otherwise. An id the canon has merged lands on the star it became.

Refused with `409`: `no_ship` as for `GET`, `not_a_route` when the star is not among the routes of the star the ship stands at, `fuel_short` when the tank holds less than the flight's full price (a blind jump is paid for in full: a bonus is found, not bought), and `nowhere_to_jump` when no uncharted sector is left. A refused flight burns nothing and moves nothing.

## `GET /api/me/economy`

Needs a session. [The economy](/lyrid/concepts/the-economy/): the light and research there is to spend, the catalogue, and what the purchases come to.

```json
{
  "light": { "earned": 1240, "spent": 300, "balance": 940 },
  "research": { "earned": 20, "spent": 20, "balance": 0 },
  "items": [
    { "item": "scanner", "currency": "light", "price": 300, "requires": null, "owned": true },
    { "item": "engine_2", "currency": "light", "price": 1500, "requires": "engine_1", "owned": false },
    { "item": "era_lens", "currency": "research", "price": 20, "requires": null, "owned": true }
  ],
  "reach": 8,
  "contracts_per_day": 1
}
```

`earned` is light the ledger paid, or research fulfilled contracts paid; `spent` is what the purchases cost and, for light, the looks through the telescope. Neither is stored: both are read on every request, after settling any contract fulfilled since it was last looked at. `items` lists every item in the catalogue's order - `scanner`, `engine_1`, `engine_2`, `antenna`, `hold_1`, `hold_2`, `probe_1`, `probe_2`, `era_lens`, `time_machine`. `reach` is the routes the drive reaches from a star and `contracts_per_day` how many contracts a day's board holds. Refused with `409` (`no_ship`) when the profile is not in the exploration mode or its expedition has not begun.

## `POST /api/me/economy/purchases`

Needs a session. Buys an item: `{"item": "scanner"}`. Answers with the economy after it, as `GET` does. Refused with `400` for a name that is not in the catalogue, and with `409`: `no_ship` as for `GET`, `already_owned` (an item is bought once), `needs_earlier` (the second stage of the engine, the hold or the probe bay waits for the first), `light_short` or `research_short` (the balance of the item's currency is less than its price). A refused purchase spends nothing.

## `GET /api/me/telescope`

Needs a session. [The telescope](/lyrid/concepts/far-instruments/#the-telescope): what a look costs in light, how far around its middle it reaches in layout units, and every field looked at, oldest first.

```json
{
  "price": 100,
  "field": 120,
  "looks": [
    { "x": 400.5, "y": 299.47, "threads": [[388.1, 310.2, 431.0, 296.4]], "looked_at": "2026-12-09T18:33:45Z" }
  ]
}
```

`threads` are `[x, y, x, y]` each: at most sixty, the strongest between the forty brightest stars of the field, strongest first. They carry no ids, because the telescope names nobody. A look whose star is not on the sky on show is left out. Refused with `409` (`no_ship`) when the profile is not in the exploration mode or its expedition has not begun.

## `POST /api/me/telescope/looks`

Needs a session. Looks at a place on the sky, `{"x": 400, "y": 300}`, and pays for it. The field is centred on the star nearest to the place. Answers with the look, as it stands among `looks`. Refused with `409`: `no_ship` as for `GET`, `nothing_there` when there is no star within a field of the place, `seen_already` when a field looked at before covers nearly the same stars (the middles closer than half a field), and `light_short`. A refused look costs nothing.

## `GET /api/me/probes`

Needs a session. [The probes](/lyrid/concepts/far-instruments/#probes): how many the bay sends at once, the four latest, newest first, and every star any probe has read, in the order they were read.

```json
{
  "bays": 1,
  "probes": [
    { "id": 2, "x": -299.36, "y": 400.75, "launched_at": "2026-12-09T15:07:00Z", "reads": 8, "read": 3, "next_at": "2026-12-09T19:07:00Z", "back_at": "2026-12-09T23:07:00Z" }
  ],
  "readings": [
    { "id": 3120, "mbid": "…", "name": "Clannad", "x": -171.4, "y": -14.7, "probe": 2, "read_at": "2026-12-09T17:07:00Z" }
  ]
}
```

`reads` is how many stars a probe set out to read and `read` how many it has; `next_at` is `null` once it is back. Nothing runs between requests: the answer is worked out from the moment of launch. A probe's `x` and `y` are `null` when the sky on show does not hold the star it was aimed at. Refused with `409` (`no_ship`) as the telescope is.

## `POST /api/me/probes`

Needs a session. Sends a probe to the star nearest to a place, `{"x": -300, "y": 400}`. Answers with the probes after it, as `GET` does. Refused with `409`: `no_ship`, `no_probe` when the ship has no probe bay, `probes_out` when every probe it can send is out, `nothing_there`, and `nothing_to_read` when that star and all its neighbours are heard or read already.

## `GET /api/me/signal`

Needs a session. [The radio from the dark](/lyrid/concepts/far-instruments/#the-radio-from-the-dark): a random playable star of a sector this person has no thread into, and up to four behind it for when its channel will not play. A different answer every time, and nothing of it is kept. The stars are shaped as in a radio, and the list is empty when nothing unheard is left to play.

```json
{ "stars": [{ "id": 5512, "mbid": "…", "name": "…", "x": -516.2, "y": 610.4, "channels": ["UU…"] }] }
```

Refused with `409`: `no_ship`, and `no_antenna` when the ship does not carry one.

## `POST /api/me/silent-channels`

Needs a session. The channels a player asked for and heard nothing from, once another had played after them: `{"channels": ["UU…"]}`, 1 to 64 of them, each by the uploads playlist the player was given. More or none answers `400` (`channels_malformed`). A channel the canon does not hold is left out without a word. Answers `204`, and sending the same again only moves its day.

A channel is off the air - out of every radio, both signals and `channels` on the card - when three accounts with a confirmed address have reported it in the last thirty days. See [Listening to the sky](/lyrid/concepts/listening-to-the-sky/#when-a-channel-will-not-play).

## `PUT /api/me/openings/{mbid}`

Needs a session. A star was listened to here: `{"how": "played"}` for thirty seconds of real sound in the player, or `{"how": "followed"}` for a link out followed to hear them. Answers `204`. Safe to send twice: the star stays open from the first time. An id the canon has merged lands on the star it became. A creative profile keeps nothing, and is answered the same.

## `POST /api/me/openings/brought`

Needs a session. Moves what a browser opened before anyone signed in into the account: `{"stars": [{"mbid": "…", "at": 1793877858948}]}`, where `at` is milliseconds since the epoch by the browser's clock, held to no later than now. At most 5,000 stars at once; more answers `400`. Answers `204`, and is safe to send twice, keeping the earliest moment of each star. These are recorded as `brought`: only the browser said so.

## `GET /api/youth/{from}`

The stars of a youth: who was putting music out in the six years from `from`,
the year someone turned fifteen. A question about the canon and not about a
person, so it needs no session, carries only years and is cached for a day like
the tiles. What `/api/youth/1998` answers on the stand's slice, cut to its first entries:

```json
{
  "from": 1998,
  "to": 2003,
  "stars": [
    { "id": 791, "name": "Britney Spears", "x": -9.3, "y": -7.15 },
    { "id": 486, "name": "Backstreet Boys", "x": -5.43, "y": -3.47 }
  ]
}
```

An artist counts when an album, an EP or a single of theirs was first released
in those years and their first record came no more than ten years before them
-- a reissued catalogue is not music coming out. Brightest first, at most
sixty, on the current sky. A year before 1900 or after this one answers `400`.
Why these rules, measured on the full canon: [your life on the
sky](/lyrid/concepts/your-life-on-the-sky/#stars-of-your-youth).

## `GET /api/sky/changes`

What changed in the sky, in one answer for one panel: the edition of the canon
this sky is and what it changed, the stars rising this week, and the releases
out within a week of today. No session; cached for five minutes. Every star in
it has a place on the current sky — what the sky cannot fly to is counted where
counts are given and never listed. Cut to its first entries:

```json
{
  "edition": {
    "number": 1,
    "sealed_at": "2026-10-16T18:54:16.71741Z",
    "stars": 206636,
    "current": true,
    "sources": [
      { "source": "musicbrainz", "version": "2026-08-15 00:21:41.385745+00", "imported_at": "2026-08-21T00:18:29.210171Z" }
    ],
    "previous": null,
    "changed": null
  },
  "rising": {
    "through": "2026-10-15",
    "days_counted": 16,
    "stars": [
      { "id": 1080756, "name": "Jess Williamson", "x": 108.9, "y": 327.96, "recent": 25.0, "earlier": 2.63 }
    ]
  },
  "releases": {
    "from": "2026-10-09",
    "to": "2026-10-23",
    "releases": [
      { "title": "The Holy Bible Live", "credit": "Manic Street Preachers", "kind": "Album", "out_on": "2026-10-23",
        "star": { "id": 2273, "name": "Manic Street Preachers", "x": 21.51, "y": 16.02 } }
    ]
  }
}
```

- `edition` is `null` until the canon is sealed. `current` is false when the
  sky was laid out again after sealing. `previous` is the edition before, with
  `same_frame`: true when this one was laid out from it, so the stars kept
  their places and a view saved before still shows the same sky. `changed` is
  `null` for the first edition; from the second it holds the counts of `new`,
  `merged` and `gone` stars, the brightest new stars, the merges as
  `{ from, into }` and the names of the stars gone dark, the brightest first by
  the place each had in the edition it left — at most 24 of each.
- `rising.through` is the last day of the week the stars rose in, `null` until
  a week and the month before it are covered; `recent` and `earlier` are
  listeners a day. At most 12, strongest rise first.
- A release is listed once, under the brightest star it credits; at most 24,
  brightest stars first. `kind` is MusicBrainz's primary type, or `null`.

Why these numbers mean what they say: [What changed in the
sky](/lyrid/concepts/what-changed-in-the-sky/) and [ADR
0022](https://github.com/lacodda/lyrid/blob/main/docs/adr/0022-living-data-from-the-daily-dumps.md).

## `GET /api/admin`

The stand's own state, for an admin: the canon, the two feeds and the counts
of accounts and mechanics — the page at `/admin` is a reading of it. Counts
only; it names nobody. `401` without a session, `403` for an account that is
not an admin (granted from the command line, never by a route). The shape is
the one [Watching a stand](/lyrid/guides/watching-a-stand/#the-admin-page)
describes; the page is its only client, so it changes with the page.

## Usage metrics

`POST /api/metrics/{mechanic}` counts one use of a mechanic. It takes no body
and answers `204`.

```
POST /api/metrics/sky_opened
204 No Content
```

The mechanic is one of a closed list the server holds, not free text from the
client:

```
sky_opened        card_opened       listen_opened
view_shared       charter_read      data_requested
lens_used         time_travelled    stars_compared
route_opened      radio_started     signal_heard
signal_found      dossier_opened    listening_linked
heard_shown       home_flown        youth_shown
lastfm_brought    letter_asked      changes_opened
mode_chosen       star_opened       expedition_begun
contract_done     ship_flown        blind_jumped
item_bought       telescope_looked  probe_sent
dark_heard        dark_found
```

A name outside the list answers `404`. The list is what stops a client
writing something that identifies a person — a search term, an artist id —
into the table; a check that only polite clients honour is not a promise.

**Storage is a counter incremented in place, keyed by `(mechanic, day)`, not a
row per event.** There is nothing to join to an account, no order to read a
session out of, and nothing that becomes personal later when a clever enough
query is written against it. A table of events with the user id left out is
still a table of events.

The accepted consequence: these numbers can answer "how many times was the
radio opened today" and can never answer "did the people who opened the radio
come back". That second question is the one the [privacy
charter](/lyrid/reference/accounts/#the-privacy-charter-export-and-delete)
does not let this service ask.

A counter that fails to write is logged and still answers `204` — a counter
is not worth failing a page over, and the visitor is here to look at the sky,
not to retry a beacon. For the same reason, [deleting an
account](/lyrid/reference/accounts/#the-privacy-charter-export-and-delete)
leaves the counters untouched: they hold no row about that person to remove.

## What is deliberately absent

- **No endpoint returns the sky.** Positions are in tiles; an API that served
  200,000 stars per pan would defeat the architecture
  ([ADR 0003](https://github.com/lacodda/lyrid/blob/main/docs/adr/0003-sky-map-architecture.md)).
- **Nothing per-user on the public routes.** The sky, the card and the search
  never ask who is asking, and they answer the same for a visitor as for a
  signed-in account. Accounts and the profile have
  [their own endpoints](/lyrid/reference/accounts/), the fog has the three under
  `/api/me` above, and the rest of the game arrives with its own versions.
- **No pagination on search.** Twelve hits is a search box, not a catalogue;
  browsing the canon is what the map is for.
- **No track previews.** A thirty-second preview needs a per-track lookup
  against a streaming API, and no dump carries the track ids to avoid one.
  What the canon holds is artist pages, so that is what `listen` serves; the
  channel embed is as close to playing as this can get without an API in the
  critical path.
