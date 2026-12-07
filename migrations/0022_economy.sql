-- The economy of light: what a listen is worth once light can be spent, the
-- second currency contracts pay, what both buy, and the contracts of the day.
-- See ADR 0035.

-- The minutes a listen was paid for, or NULL for a listen that paid nothing.
--
-- Light can be spent from this version on, so it is guarded against listening
-- that never happened: a listen counts no more minutes than passed before the
-- next one, and a day pays for no more than so many minutes of listening. The
-- second rule needs to know how many minutes of a day are paid already, and
-- the light alone cannot say: five light are five familiar minutes or one new
-- one. The row keeps what it was paid for beside what it paid, as it keeps the
-- light itself: written once, under the rule of its day.
ALTER TABLE listen ADD COLUMN minutes smallint CHECK (minutes > 0);

-- Every paid listen so far was paid under the rule of ADR 0019: the length
-- rounded to the minute, at least one and at most fifteen, and three when the
-- length was not reported. That is what each of them was paid for.
UPDATE listen
SET minutes = CASE WHEN seconds IS NULL THEN 3 ELSE LEAST(GREATEST((seconds + 30) / 60, 1), 15) END
WHERE light IS NOT NULL;

-- Paid for minutes exactly when it paid light.
ALTER TABLE listen ADD CONSTRAINT listen_minutes_with_light CHECK ((light IS NULL) = (minutes IS NULL));

-- What a person bought, once each.
--
-- The balance of either currency is not stored: it is what was gathered -- the
-- ledger's light, the research of the contracts fulfilled -- less what this
-- table says was spent, so it cannot drift from either. An item is bought once
-- and kept; a row is written once and never changed, and keeps the price it
-- was bought at under the rule of its day, as a listen keeps its light.
CREATE TABLE purchase (
    user_id   integer     NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
    -- The ship's upgrades, bought with light, and the lenses, bought with
    -- research. The catalogue -- prices, and which item needs which -- lives in
    -- the code; the row keeps what was paid.
    item      text        NOT NULL CHECK (item IN (
        'engine_1', 'engine_2', 'scanner', 'antenna', 'hold_1', 'hold_2',
        'era_lens', 'time_machine'
    )),
    currency  text        NOT NULL CHECK (currency IN ('light', 'research')),
    price     integer     NOT NULL CHECK (price > 0),
    bought_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, item)
);

-- The contracts of the day, beside the expedition's first.
--
-- 'sector': open so many new stars of a star's neighbourhood, as the home
-- sector asks of the home port. 'station': open so many new stars of a
-- station's roster -- a label's, or a scene's.
ALTER TABLE contract DROP CONSTRAINT contract_kind_check;
ALTER TABLE contract ADD CONSTRAINT contract_kind_check CHECK (kind IN ('home_sector', 'sector', 'station'));

-- The research a contract pays once fulfilled, written when it is issued: a
-- contract says what it is worth before anyone takes it up. The expedition's
-- first contract pays what a contract of the day does; those fulfilled before
-- this version pay it too, at the moment they were fulfilled.
ALTER TABLE contract ADD COLUMN reward smallint NOT NULL DEFAULT 10 CHECK (reward >= 0);
ALTER TABLE contract ALTER COLUMN reward DROP DEFAULT;

-- The day a contract of the day belongs to, in UTC, and its place on that
-- day's board. NULL for the expedition's first, which has no day. A contract
-- of the day is open until the day ends: the board turns over at midnight UTC,
-- the same moment for everyone, as the sky is the same sky for everyone.
ALTER TABLE contract ADD COLUMN day date;
ALTER TABLE contract ADD COLUMN slot smallint CHECK (slot >= 0);
ALTER TABLE contract ADD CONSTRAINT contract_daily_has_a_day
    CHECK ((kind = 'home_sector') = (day IS NULL) AND (day IS NULL) = (slot IS NULL));
-- Fulfilled within its day, or not at all.
ALTER TABLE contract ADD CONSTRAINT contract_done_within_its_day
    CHECK (day IS NULL OR done_at IS NULL OR done_at < ((day + 1)::timestamp AT TIME ZONE 'UTC'));

-- The station a station contract is about: a Discogs label, or a scene by its
-- Wikidata place. Ids the sources keep, as stars are kept by MusicBrainz id, so
-- a contract outlives a rebuilt canon. Exactly one, and only for a station.
ALTER TABLE contract ADD COLUMN label_id integer;
ALTER TABLE contract ADD COLUMN scene_qid integer;
ALTER TABLE contract ADD CONSTRAINT contract_station_is_one
    CHECK ((kind = 'station') = (label_id IS NOT NULL OR scene_qid IS NOT NULL) AND (label_id IS NULL OR scene_qid IS NULL));

-- One contract per place on a day's board: two tabs reading the board at the
-- same moment issue it once.
CREATE UNIQUE INDEX contract_board_slot ON contract (user_id, day, slot) WHERE day IS NOT NULL;
