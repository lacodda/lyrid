# 33. A phone on its side

Date: 2026-12-04

## Status

Accepted. Arranges the short-and-wide window that ADR 0031 left out.

## Context

ADR 0031 arranged the sky's chrome for a phone held upright: below 48 rem of
width the card and the left column become sheets from the bottom edge and the
player sits under the search box. Turned on its side, the same phone is about
844 by 390 CSS pixels -- wider than that boundary -- and got the wide layout in
a window 390 px tall.

Measured at 844x390: the left column's instruments and nearest stars were
squeezed to their headings, the halo picker took the middle of it, and the
status line ran into the language button. On the right the compass stood above
the player, and between them they took the whole height: an open card got
nothing, and a playing video took 296 of the 294 px the column had.

What holds for upright holds here: YouTube's player wants at least 200 by 200
and must stay in view while it plays, an `iframe` moved elsewhere in the
document loads again and the song starts over, and nothing modal may sit on the
sky. What is different is the shape: there is no height for two things one
above the other, and width for two side by side.

## Decision

**A third arrangement, `short`: under 30 rem tall and at least 40 rem wide.**
Every phone on its side (the tallest are about 430 px) and no laptop window.
`narrow` keeps what is left below 48 rem wide, plus anything under 40 rem
however short, where a column beside the player would have no width; `wide` is
the rest. The three never overlap. They are Tailwind variants in `styles.css`
(`narrow:`, `short:`, `wide:`, and `compact:` for either phone arrangement) and
the same media queries in `web/src/sky/layout.ts`, and a test holds the two
copies to each other: the classes that move the pieces and the code that
decides which pieces there are change at the same pixel.

**The upright arrangement turned on its side.** Upright, the player is on top
and the sheet below; on its side, the player is on the left and the sheet on
the right:

- The mark and the Menu button share the top-left corner; the search box is in
  the top-right.
- The column of the player and what is marked hangs down the left from under
  the mark: the player first, then the gathering, the route, and what the
  expedition asks next (the first hint in the fog, the contract in hand).
- The card's sheet and the menu's sheet come in from the right edge, from under
  the search box to the bottom, one at a time as upright. A sheet is as wide as
  the search box above it plus the gutter, so the two read as one column.
- Both columns are `--side` wide: 22 rem, or half the window less the gutters
  where that is less, so on the smallest phone (667x375) they still do not
  meet.

At 844x390 that gives the playing video 334 by 200 on the left and the card 330
px of reading height on the right, with the star picked between them.

**The same elements, moved by classes.** The player stays in the one column it
has always been in, and the column is moved to the left by `short:` classes, so
turning the phone from upright to its side, or a window from wide to short,
keeps the player and its song (measured: the same `iframe` before and after
each turn).

**What is marked scrolls under the player.** On a short window the gathering,
the route and the prompts sit in a box of their own that scrolls once the
player has taken its height; the player above it never scrolls away, as
YouTube asks. Everywhere else that box is `display: contents` and its pieces
are the column's, as before.

**A star picked lands in the free sky.** `aimInto` replaces `aboveSheet`: it
moves the camera so the star lands in the middle of the part of the window the
column and the sheet leave free, each axis on its own. Upright that is the
strip above the sheet, as before; on its side, between the column and the
sheet, under the search box. The sheet's edge there is the column's mirrored,
worked out rather than measured, since the sheet has not opened when the star
is picked.

**The search box rides above the sheets.** On its side the card's sheet hangs
right under the box where its results drop down; the box's layer is one above
the sheets', so the results cover the card they are about to replace.

## Consequences

- A phone on its side has everything a wide window has, in a shape it can
  hold: no column is squeezed to its heading, and a playing video takes the
  height of its own column, not the card's.
- With the video playing, the route and the prompts under it get a few dozen
  pixels and scroll. That is a phone's size; stopping the player gives them
  the column.
- The menu button moves between the bottom-left corner (upright) and the
  top-left (on its side). On its side the corner below the player is not
  there to be had.
- `narrow.ts` became `layout.ts`; it holds all three arrangements.
- A desktop window made shorter than 30 rem gets the short arrangement too.
  That is the same shape with the same problem, so the same answer.
