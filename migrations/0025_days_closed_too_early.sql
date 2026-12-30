-- Days of listening that were closed before their own dump had come.
--
-- The dump of the instant after midnight used to close the day before it. When
-- it was published ahead of the day's own, which since November 2026 it is, the
-- day was closed with nothing in it and its dump was never read. Everything
-- from the end of the last dump that spans a day is opened again: what is still
-- on offer is read, and the rest closes as missing, which is what it is.
WITH reached AS (
    SELECT (max(span_to) AT TIME ZONE 'UTC')::date AS day
    FROM feed_run
    WHERE feed = 'listening' AND error IS NULL AND span_to - span_from > interval '1 minute'
),
uncounted AS (
    DELETE FROM artist_day a USING reached r WHERE a.day >= r.day
)
UPDATE listening_day d
SET closed_at = NULL, listeners = NULL
FROM reached r
WHERE d.day >= r.day AND d.closed_at IS NOT NULL;
