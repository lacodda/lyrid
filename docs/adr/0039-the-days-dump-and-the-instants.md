# 39. The day's dump and the instant's

Date: 2026-12-30

## Status

Accepted. Amends [ADR 0022](0022-living-data-from-the-daily-dumps.md): how the
daily dumps are ordered, and what happens to one with nothing in it.

## Context

A stand read one day of listening out of the thirty-two from 19 November to 20
December 2026, and nothing rose on its sky.

ListenBrainz publishes two dumps a day. Measured on `data.metabrainz.org` on
2026-12-30, over the thirty dumps on offer, twelve of them weighed:

| | The day's own | The instant's |
| --- | --- | --- |
| Number | the lower | the higher |
| Span | a day | a second or less |
| Size, Parquet copy | 380 MB to over 1 GB | 20 to 40 KB |
| There at | 00:40 to 03:15 UTC | 00:00 |

The feed read the dumps with a higher number than the last one counted, and
counting one closed every day before its end. Looking every half hour, it met the
instant's dump first, closed the day with nothing in it, and never read the day's
own, whose number was now behind it. Until the middle of November both were there
within minutes, and the order held by luck.

The second fault lay under the first. ListenBrainz published three days' dumps in
ten (20, 22 and 28 December) with no listens in them. The feed refused such a
dump, as ADR 0022 has it, and stopped at it: 445 times in nine days.

## Decision

**Only a dump of a real span moves the feed on.** What is read is every dump not
yet counted with a number after the last one that spans more than a minute, and
only such a dump closes the days before its end. An instant's dump is read when
it is met, and gives its day the few listens it holds.

**A day's dump with nothing in it is refused while it is the latest, and passed
over once a dump cut on a later day is on offer.** Refusing keeps it in sight: a
change of format would look the same. Passing over it costs one day, which reads
as missing and not as quiet, because the dump counts as covering none of it.

**The days closed too early are opened again by a migration**, from the end of
the last real dump on. The dumps still on offer, about two weeks of them, fill
their days, and the rest close as missing.

**A week of cover is seven days less an hour.** Dumps are cut some seconds past
midnight, so seven of them on days apart cover less than seven days.

## Alternatives considered

**Waiting for the number before.** The numbers are shared with the full exports,
so a gap is as often a dump of another kind, and the feed would wait for ever.

**Ignoring the small dumps by their size.** The span is what makes a dump the
instant's, it is written inside, and it needs no threshold on how much the world
listens.

## Consequences

- A dump that comes more than a day late, after the next day's own, is still
  passed over: its days are closed by then.
- Rising needs three covered days of the last seven, so three hollow dumps in ten
  days do not silence it.
