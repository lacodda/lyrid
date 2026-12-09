-- The far instruments: the telescope's looks and the probes sent out. The
-- radio from the dark keeps nothing. See ADR 0036.

-- The probe bay, in two stages: how many probes can be out at once.
ALTER TABLE purchase DROP CONSTRAINT purchase_item_check;
ALTER TABLE purchase ADD CONSTRAINT purchase_item_check CHECK (item IN (
    'engine_1', 'engine_2', 'scanner', 'antenna', 'hold_1', 'hold_2',
    'probe_1', 'probe_2', 'era_lens', 'time_machine'
));

-- A look through the telescope, paid for with light and kept.
--
-- What it shows is not stored: it is the field around one star on the sky on
-- show, read when it is asked for, so a look outlives a new layout the way an
-- opening does -- the star is where the new sky puts it, and the field is what
-- lies around it there. A row is written once and never changed, and keeps
-- the light it cost under the rule of its day, as a purchase keeps its price:
-- the balance of light is what was gathered less both logs.
CREATE TABLE telescope_look (
    id        integer     GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id   integer     NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
    -- The star nearest to where the telescope was aimed, by MusicBrainz id.
    -- The person is not told which: a look shows structure, not names.
    star_mbid uuid        NOT NULL,
    price     integer     NOT NULL CHECK (price > 0),
    looked_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX telescope_look_user_idx ON telescope_look (user_id, looked_at, id);

-- A probe sent to a sector.
--
-- It reads one star of its list an hour from the moment it was launched, and
-- is back when it has read the last. Neither is stored: how far it has come is
-- the clock's to say, so nothing has to run while nobody is looking, and
-- nothing can fall behind.
CREATE TABLE probe (
    id          integer     GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id     integer     NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
    -- The star it was aimed at, whose sector it reads.
    star_mbid   uuid        NOT NULL,
    -- The stars it set out to read, in the order it reads them, decided at the
    -- launch: a list worked out from the sky each time would change under a
    -- probe that is already out.
    reads       uuid[]      NOT NULL CHECK (cardinality(reads) BETWEEN 1 AND 8 AND array_position(reads, NULL) IS NULL),
    launched_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX probe_user_idx ON probe (user_id, launched_at, id);
