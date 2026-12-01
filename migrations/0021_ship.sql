-- The ship: flights along the similarity edges, and blind jumps into the
-- dark. See ADR 0032.
--
-- One table, the log of flights, and nothing else. Where the ship stands is
-- the star the last flight that arrived came to, or the home port before any
-- did, and how much fuel it holds is worked out from this log and the
-- openings: a position or a tank stored beside them would be a second record
-- of the same flights, and could only drift from the first.

-- A flight the ship made, or tried to.
--
-- Stars by MusicBrainz id, as everything a person keeps is, so the log
-- outlives a rebuilt canon and is carried through the redirects with the
-- openings. A flight is written once and never changed: what it cost is what
-- it cost under the rule of its day, as a listen keeps the light it paid.
CREATE TABLE flight (
    id        integer     GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id   integer     NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
    -- 'hop': along one of the routes of the star the ship stood at.
    -- 'blind': a jump into a sector the person has no thread into.
    kind      text        NOT NULL CHECK (kind IN ('hop', 'blind')),
    -- Where the ship stood when it set off.
    from_mbid uuid        NOT NULL,
    -- Where it came out, or NULL when it came out nowhere: a blind jump that
    -- misfired leaves the ship where it was.
    to_mbid   uuid,
    -- 'arrived': it came out at `to_mbid`.
    -- 'lost': the jump misfired; the fuel is gone and the ship stayed.
    -- 'bonus': a blind jump that arrived and burnt nothing.
    outcome   text        NOT NULL CHECK (outcome IN ('arrived', 'lost', 'bonus')),
    -- The fuel it burnt. The rule that set it lives in the code; the row keeps
    -- what was paid.
    cost      smallint    NOT NULL CHECK (cost >= 0),
    flown_at  timestamptz NOT NULL DEFAULT now(),
    -- A flight that came out nowhere is exactly a lost one.
    CHECK ((outcome = 'lost') = (to_mbid IS NULL)),
    -- Only a blind jump is a gamble; a hop along a route always arrives.
    CHECK (kind = 'blind' OR outcome = 'arrived')
);

-- The log is read per person, in the order it was flown: for where the ship
-- stands, and for the fuel.
CREATE INDEX flight_user_idx ON flight (user_id, flown_at, id);
