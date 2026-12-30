---
title: Listening to the sky
description: The one player, the radio of a nebula and of a station, the signal of the day, and the radio from the dark.
---

The sky shows where music sits; listening is how you find out what it sounds
like. Everything plays through **one player**, in the corner under the card (on a
phone, under the search box, or on the left when the phone is on its side), and
keeps playing while you fly somewhere else — close the card, search for another
star, open a third, and the music carries on.

What plays is always an artist's own YouTube channel, embedded. The canon links
an artist to a channel, not a song to a service, so the unit here is a star, not
a track — see
[ADR 0011](https://github.com/lacodda/lyrid/blob/main/docs/adr/0011-listening-from-the-canon.md).

## A star's channel

A card with a channel offers to play it. The channel plays through its uploads,
newest first, as long as you leave it on - without its Shorts, where YouTube can
list the rest apart from them, and so does every radio. A star with several
channels plays the first of them that answers.

## The radio of a nebula

A radio plays the stars of one genre or style, one song each, one star after
another. It is started two ways:

- **From a card** — the radio of that star's nebula.
- **From the player's corner** — the radio of the place the view is looking at,
  the same place the compass names.

The nebula is the stars that carry it as their **main** genre or style — the one
most of their releases carry — which is exactly who is written under that name
on the sky. A style is offered when its radio has at least eight stars to play;
below that it would loop two or three channels, and its genre is offered
instead.

The order is shuffled for every radio, with bright stars coming up more often
than faint ones — the same brightness the sky draws — and the faint ones still
on the air. When a queue of fifty runs out, a fresh one follows without a gap,
without bringing back what has just played.

**The view goes along only if you do.** If the card open is the star that is
playing, the next song opens the next star and flies there. If you have gone off
to look at something else, the radio changes the song and leaves the view
alone.

The minimap marks the star that is playing, so you can see where the sound comes
from.

## The radio of a station

A label and a place have a radio too, from their
[dossier](/lyrid/concepts/dossiers/): **Radio · Motown**, **Radio · Detroit**. It
plays the station's people whatever they sound like, which is what sets it apart
from a nebula: one label's soul, techno and folk one after another, because the
same person signed them. Everything else is the same - one song each, bright stars
more often, a fresh queue when one runs out.

The dossier says how many of its people have a channel, which is what the radio
plays from; with none there is no button. Starting it closes the dossier, since
the player must stay in sight while it plays, and the station's name at the head
of the player opens it again.

## The signal of the day

One faint star, somewhere in the dark — a star the wide sky does not draw, that
only shows once you have zoomed in. Its name is hidden: you hear it first, the
minimap shows where it is, and you find out who it is by going there — press
**Go to the signal**, or fly there yourself and open it.

It is the same signal for everyone on the same day, so it can be talked about,
and it turns over at your own midnight.

In the [exploration mode](/lyrid/concepts/two-modes/) the signal is picked up by
the ship's antenna, bought with light - [the economy](/lyrid/concepts/the-economy/).
Until the ship carries one, the button says so and leads to the upgrades.

## The radio from the dark

The same antenna picks up a second thing in the exploration mode: a random star from
a part of the sky where you have heard nobody. It plays faintly, without a name
and without a mark on the minimap, and gets louder as you move the sky towards
it. [Instruments that see far](/lyrid/concepts/far-instruments/#the-radio-from-the-dark)
says how it is found.

## When a channel will not play

About one channel in five does not play in an embedded player, and such channels
say nothing — no error, just a black box. The player gives a star four
seconds, counted from when the player itself has loaded, and longer where that
was slow. Within them it tries the star's other channels too, where it has any.
If none of them answers:

- a **radio** goes on to the next star;
- the **signal** moves to the next star of the day's list — the same list for
  everyone, so it stays one signal;
- the **radio from the dark** picks up another star, unless this one has sounded
  already or you have reached it: then it stays, and says so;
- a **card's channel** says it does not play outside YouTube; the link to it is
  on the card.

**A channel found silent is passed over for a month.** Your browser remembers it,
once something else has played after it: silence before that may as well be your
connection. With an account the page also tells the server, and when three people
have found the same channel silent it is offered to nobody. The reports run out
after a month, so a channel that starts to play comes back by itself - see
[ADR 0038](https://github.com/lacodda/lyrid/blob/main/docs/adr/0038-channels-that-stay-silent.md).

**Open lyrid by a name, not by a number.** On a page at `http://192.0.2.7` YouTube
plays fewer than half of the channels, and on the same page at a name - a domain,
the name of a machine at home, `localhost` - four in five. When something stays
silent on a page opened by a number, the player says that, and nothing is
reported.

If twelve stars in a row stay silent, the radio stops and says it has lost
YouTube, rather than skipping through its whole queue. A radio with fewer stars
than that stops once each of them has been tried. If the player has not loaded
in half a minute, that is said in its place, and nothing is skipped: it plays if
it loads after all.

The player loads YouTube's script only when you first press play. A visitor who
never listens never meets YouTube.
