//! The ship: where a person stands on the sky, the routes from there, the fuel
//! that moves it, and the blind jump into the dark.
//!
//! A person in the exploration mode has a ship from the moment the expedition
//! begins. It stands at the home port, and moves two ways:
//!
//! - **A hop** along one of the routes of the star it stands at: that star's
//!   [`ROUTES`] strongest neighbours by the similarity the sky on show was laid
//!   out from -- the edges the echoes and the sectors are read from. A hop
//!   costs [`HOP`] and always arrives.
//! - **A blind jump** into a sector the person has no thread into: an unheard
//!   star none of whose neighbours they have heard either. It costs [`BLIND`]
//!   and is a gamble: one jump in four misfires and leaves the ship where it
//!   was with the fuel gone, one in four is a bonus sector that burns nothing,
//!   and the rest simply arrive.
//!
//! The ship opens nothing. Listening opens a star wherever it is heard, as it
//! did before there was a ship (ADR 0026); the ship is reach -- a way into the
//! sky past the three echoes of each open star -- and fuel is what listening to
//! something new pays for it.
//!
//! **Fuel is read, never stored.** The tank holds [`TANK`] and starts full;
//! every star first heard tops it up by one, and every flight burns what it
//! cost. The amount is a fold over the moments new stars were first heard and
//! the log of flights, from the first flight on: before it the tank is full,
//! whatever was heard. Where the ship stands is not stored either: it is the
//! star the last flight that arrived came to, or the home port. See ADR 0032.

use std::collections::HashSet;

use serde::Serialize;
use sqlx::{Connection, PgConnection};
use time::OffsetDateTime;
use uuid::Uuid;

use crate::expedition::{Port, placed};
use crate::import::special::special_purpose;

/// How much fuel the tank holds. A full tank is twelve hops, or three blind
/// jumps: enough to follow a thread a long way, not enough to roam the whole
/// sky without listening on the way.
pub const TANK: i16 = 12;
/// What a hop along a route burns: one star's worth.
pub const HOP: i16 = 1;
/// What a blind jump burns, unless it comes out in a bonus sector: a third of
/// the tank, so a jump is a decision and three in a row empty it.
pub const BLIND: i16 = 4;
/// How many routes a star has: its strongest neighbours on the sky shown. The
/// drive's reach without an engine; each stage of the engine, bought with
/// light, adds four (`economy::Owned::reach`).
pub const ROUTES: i64 = 8;

/// Placed stars looked at in one draw of a blind jump's destination, and how
/// many draws are made before the sky is taken to have no uncharted sector.
const CANDIDATES: i64 = 64;
const DRAWS: usize = 8;

/// How the ship moved.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Hop,
    Blind,
}

impl Kind {
    fn as_str(self) -> &'static str {
        match self {
            Self::Hop => "hop",
            Self::Blind => "blind",
        }
    }

    fn parse(text: &str) -> Self {
        if text == "blind" { Self::Blind } else { Self::Hop }
    }

    /// The fuel the tank must hold before setting off. A blind jump is paid
    /// for in full: a bonus is found on arriving, not bought.
    const fn price(self) -> i16 {
        match self {
            Self::Hop => HOP,
            Self::Blind => BLIND,
        }
    }
}

/// What a flight came to.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Outcome {
    /// It came out where it was going.
    Arrived,
    /// A blind jump that misfired: the fuel is gone and the ship stayed.
    Lost,
    /// A blind jump that arrived and burnt nothing.
    Bonus,
}

impl Outcome {
    fn as_str(self) -> &'static str {
        match self {
            Self::Arrived => "arrived",
            Self::Lost => "lost",
            Self::Bonus => "bonus",
        }
    }

    fn parse(text: &str) -> Self {
        match text {
            "lost" => Self::Lost,
            "bonus" => Self::Bonus,
            _ => Self::Arrived,
        }
    }
}

/// What a blind jump comes to, from one roll of a fair four-sided die: one face
/// misfires, one is a bonus sector, two simply arrive.
fn outcome_of(roll: u8) -> Outcome {
    match roll % 4 {
        0 => Outcome::Lost,
        1 => Outcome::Bonus,
        _ => Outcome::Arrived,
    }
}

/// What a flight burns once it is known how it came out.
fn cost_of(kind: Kind, outcome: Outcome) -> i16 {
    match (kind, outcome) {
        (Kind::Blind, Outcome::Bonus) => 0,
        (kind, _) => kind.price(),
    }
}

/// A star the ship can hop to from where it stands.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Route {
    pub id: i32,
    pub mbid: Uuid,
    pub x: f32,
    pub y: f32,
}

/// A flight in the log.
#[derive(Debug, Clone, PartialEq)]
pub struct Flight {
    pub kind: Kind,
    pub outcome: Outcome,
    pub from: Uuid,
    /// `None` exactly when the flight was lost.
    pub to: Option<Uuid>,
    pub cost: i16,
    pub at: OffsetDateTime,
}

/// The ship as it stands.
#[derive(Debug, Clone, PartialEq)]
pub struct Ship {
    /// The star it stands at, placed when the sky on show holds it.
    pub star: Port,
    pub fuel: i16,
    /// How many routes the drive reaches from a star.
    pub reach: i64,
    /// Empty when the sky on show does not hold the star it stands at: a blind
    /// jump is then the way on.
    pub routes: Vec<Route>,
    pub last: Option<Flight>,
}

/// Where to go.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Heading {
    /// Along a route, to the star with this MusicBrainz id.
    Hop(Uuid),
    /// Into the dark.
    Blind,
}

/// Why a flight was not made.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refusal {
    /// Only the exploration mode has a ship, from the moment its expedition
    /// begins.
    NoShip,
    /// The star is not one of the routes of the star the ship stands at.
    NotARoute,
    /// The tank holds less than the flight costs.
    FuelShort,
    /// The sky has no sector left that this person has no thread into.
    NowhereToJump,
}

/// The fuel in the tank, from the moments new stars were first heard and the
/// flights flown, each with what it burnt.
///
/// The tank starts full, so until the first flight it is full whatever was
/// heard; from then on every new star adds one and every flight takes what it
/// cost, in the order they happened, never past full and never below empty. A
/// new star and a flight at the same moment are taken star first. Flights at
/// the same moment keep the order they are given in.
pub fn fuel(heard: &[OffsetDateTime], flown: &[(OffsetDateTime, i16)]) -> i16 {
    let Some(first) = flown.iter().map(|(at, _)| *at).min() else {
        return TANK;
    };
    let mut events: Vec<(OffsetDateTime, u8, i16)> = heard.iter().filter(|at| **at >= first).map(|at| (*at, 0, 1)).collect();
    events.extend(flown.iter().map(|(at, cost)| (*at, 1, -*cost)));
    // Stable, so flights at one moment stay in the order of the log.
    events.sort_by_key(|(at, order, _)| (*at, *order));
    events.iter().fold(TANK, |tank, (_, _, change)| tank.saturating_add(*change).clamp(0, TANK))
}

/// The ship of this person, or `None` when they have none: a mode other than
/// the exploration, or an expedition not begun.
pub async fn ship(conn: &mut PgConnection, user: i32) -> sqlx::Result<Option<Ship>> {
    let Some(home) = launched(conn, user, false).await? else {
        return Ok(None);
    };
    let log = flights(conn, user).await?;
    let star = port(conn, standing(&log, home)).await?;
    let reach = crate::economy::owned(conn, user).await?.reach();
    let routes = match placed_id(&star) {
        Some(id) => routes(conn, id, reach).await?,
        None => Vec::new(),
    };
    let fuel = tank(conn, user, &log).await?;
    Ok(Some(Ship {
        star,
        fuel,
        reach,
        routes,
        last: log.last().cloned(),
    }))
}

/// Whether this person has a ship: the exploration mode, its expedition begun.
pub async fn has_ship(conn: &mut PgConnection, user: i32) -> sqlx::Result<bool> {
    Ok(launched(conn, user, false).await?.is_some())
}

/// The star the ship stands at, and the routes from there, or `None` without a
/// ship. What a contract of the day is issued about.
pub(crate) async fn whereabouts(conn: &mut PgConnection, user: i32) -> sqlx::Result<Option<(Port, Vec<Route>)>> {
    let Some(home) = launched(conn, user, false).await? else {
        return Ok(None);
    };
    let log = flights(conn, user).await?;
    let star = port(conn, standing(&log, home)).await?;
    let reach = crate::economy::owned(conn, user).await?.reach();
    let routes = match placed_id(&star) {
        Some(id) => routes(conn, id, reach).await?,
        None => Vec::new(),
    };
    Ok(Some((star, routes)))
}

/// Flies the ship: a hop along a route, or a blind jump. The flight is written
/// to the log, and the fuel it burnt is gone from the tank by that alone.
///
/// One flight at a time per person: the profile is held for the transaction,
/// so two tabs cannot both spend the last of the tank. New stars heard at the
/// same moment only raise the fuel, and need no waiting for.
pub async fn fly(conn: &mut PgConnection, user: i32, heading: Heading) -> sqlx::Result<Result<Flight, Refusal>> {
    let mut tx = conn.begin().await?;
    let Some(home) = launched(&mut tx, user, true).await? else {
        return Ok(Err(Refusal::NoShip));
    };
    let log = flights(&mut tx, user).await?;
    let from = standing(&log, home);
    let kind = match heading {
        Heading::Hop(_) => Kind::Hop,
        Heading::Blind => Kind::Blind,
    };
    if tank(&mut tx, user, &log).await? < kind.price() {
        return Ok(Err(Refusal::FuelShort));
    }

    let (outcome, to) = match heading {
        Heading::Hop(to) => {
            // A page left open across a new canon may name a star by an id
            // MusicBrainz has since merged.
            let to: Uuid =
                sqlx::query_scalar("SELECT COALESCE((SELECT t.mbid FROM artist_redirect r JOIN artist t ON t.id = r.artist_id WHERE r.mbid = $1), $1)")
                    .bind(to)
                    .fetch_one(&mut *tx)
                    .await?;
            let here = port(&mut tx, from).await?;
            let reach = crate::economy::owned(&mut tx, user).await?.reach();
            let reachable = match placed_id(&here) {
                Some(id) => routes(&mut tx, id, reach).await?.iter().any(|route| route.mbid == to),
                None => false,
            };
            if !reachable {
                return Ok(Err(Refusal::NotARoute));
            }
            (Outcome::Arrived, Some(to))
        }
        Heading::Blind => {
            // The destination first, whatever the die says: a sky with nowhere
            // left to jump to refuses the jump rather than taking the fuel for
            // a misfire.
            let Some(to) = uncharted(&mut tx, user, from).await? else {
                return Ok(Err(Refusal::NowhereToJump));
            };
            let outcome = outcome_of(rand::random::<u8>());
            (outcome, (outcome != Outcome::Lost).then_some(to))
        }
    };

    let cost = cost_of(kind, outcome);
    let at: OffsetDateTime =
        sqlx::query_scalar("INSERT INTO flight (user_id, kind, from_mbid, to_mbid, outcome, cost) VALUES ($1, $2, $3, $4, $5, $6) RETURNING flown_at")
            .bind(user)
            .bind(kind.as_str())
            .bind(from)
            .bind(to)
            .bind(outcome.as_str())
            .bind(cost)
            .fetch_one(&mut *tx)
            .await?;
    tx.commit().await?;
    Ok(Ok(Flight {
        kind,
        outcome,
        from,
        to,
        cost,
        at,
    }))
}

/// The home port of a person who has a ship, or `None`. Held for the rest of
/// the transaction with `lock`.
async fn launched(conn: &mut PgConnection, user: i32, lock: bool) -> sqlx::Result<Option<Uuid>> {
    let sql = if lock {
        "SELECT mode, home_port FROM user_profile WHERE user_id = $1 FOR UPDATE"
    } else {
        "SELECT mode, home_port FROM user_profile WHERE user_id = $1"
    };
    let row = sqlx::query_as::<_, (Option<String>, Option<Uuid>)>(sql).bind(user).fetch_optional(conn).await?;
    Ok(match row {
        Some((Some(mode), Some(home))) if mode == "explore" => Some(home),
        _ => None,
    })
}

/// Where the ship stands: where the last flight that arrived came out, or the
/// home port before any did. A lost jump leaves it where it was.
fn standing(log: &[Flight], home: Uuid) -> Uuid {
    log.iter().rev().find_map(|flight| flight.to).unwrap_or(home)
}

fn placed_id(star: &Port) -> Option<i32> {
    star.id.filter(|_| star.x.is_some())
}

/// The log of this person's flights, in the order they were flown.
async fn flights(conn: &mut PgConnection, user: i32) -> sqlx::Result<Vec<Flight>> {
    let rows = sqlx::query_as::<_, (String, String, Uuid, Option<Uuid>, i16, OffsetDateTime)>(
        "SELECT kind, outcome, from_mbid, to_mbid, cost, flown_at FROM flight WHERE user_id = $1 ORDER BY flown_at, id",
    )
    .bind(user)
    .fetch_all(conn)
    .await?;
    Ok(rows
        .into_iter()
        .map(|(kind, outcome, from, to, cost, at)| Flight {
            kind: Kind::parse(&kind),
            outcome: Outcome::parse(&outcome),
            from,
            to,
            cost,
            at,
        })
        .collect())
}

/// A star by MusicBrainz id, placed where the sky on show puts it.
async fn port(conn: &mut PgConnection, mbid: Uuid) -> sqlx::Result<Port> {
    let row = sqlx::query_as::<_, (i32, String, Option<f32>, Option<f32>)>(
        "SELECT a.id, a.name, p.x, p.y
         FROM artist a
         LEFT JOIN artist_position p ON p.artist_id = a.id
             AND p.layout_id = (SELECT id FROM sky_layout ORDER BY created_at DESC LIMIT 1)
         WHERE a.mbid = $1",
    )
    .bind(mbid)
    .fetch_optional(conn)
    .await?;
    Ok(match row {
        Some((id, name, x, y)) => placed(mbid, Some(id), Some(name), x, y),
        None => placed(mbid, None, None, None, None),
    })
}

/// The routes of a star: its `reach` strongest neighbours on the sky shown,
/// without the special purpose artists, in the order the echoes rank them.
pub(crate) async fn routes(conn: &mut PgConnection, star: i32, reach: i64) -> sqlx::Result<Vec<Route>> {
    let rows = sqlx::query_as::<_, (i32, Uuid, f32, f32)>(
        "WITH shown AS MATERIALIZED (
             SELECT id, metric_id FROM sky_layout ORDER BY created_at DESC LIMIT 1
         ),
         edge AS (
             SELECT e.target_id AS other, e.score FROM artist_similarity e, shown
             WHERE e.metric_id = shown.metric_id AND e.source_id = $1
             UNION ALL
             SELECT e.source_id, e.score FROM artist_similarity e, shown
             WHERE e.metric_id = shown.metric_id AND e.target_id = $1
         )
         SELECT a.id, a.mbid, p.x, p.y
         FROM edge
         JOIN shown ON true
         JOIN artist_position p ON p.layout_id = shown.id AND p.artist_id = edge.other
         JOIN artist a ON a.id = edge.other
         WHERE a.mbid <> ALL($2::uuid[])
         ORDER BY edge.score DESC, edge.other
         LIMIT $3",
    )
    .bind(star)
    .bind(special_purpose())
    .bind(reach)
    .fetch_all(conn)
    .await?;
    Ok(rows.into_iter().map(|(id, mbid, x, y)| Route { id, mbid, x, y }).collect())
}

/// The fuel in the tank now, for this log.
async fn tank(conn: &mut PgConnection, user: i32, log: &[Flight]) -> sqlx::Result<i16> {
    let Some(first) = log.first() else {
        return Ok(TANK);
    };
    let heard = heard_since(conn, user, first.at).await?;
    let flown: Vec<(OffsetDateTime, i16)> = log.iter().map(|flight| (flight.at, flight.cost)).collect();
    Ok(fuel(&heard, &flown))
}

/// The moments, from `since` on, that this person first heard a star.
///
/// First by every record, so a star heard years ago is not new today, however
/// it is heard again; and new only when what first heard it is listening that
/// counts -- a listen paid for while the account was linked, or an opening here
/// other than the star an expedition was named from. A history read in, and a
/// file, open stars and refuel nothing, as they pay no light (ADR 0020).
async fn heard_since(conn: &mut PgConnection, user: i32, since: OffsetDateTime) -> sqlx::Result<Vec<OffsetDateTime>> {
    sqlx::query_scalar(
        "SELECT first FROM (
             SELECT mbid, min(at) AS first, min(at) FILTER (WHERE counts) AS counted
             FROM (
                 SELECT artist AS mbid, l.listened_at AS at, l.light IS NOT NULL AS counts
                 FROM listen l, unnest(l.artist_mbids) AS artist
                 WHERE l.user_id = $1
                 UNION ALL
                 SELECT o.artist_mbid, o.opened_at, o.how <> 'named'
                 FROM star_opening o
                 WHERE o.user_id = $1
             ) records
             GROUP BY mbid
         ) firsts
         WHERE first >= $2 AND counted = first AND mbid <> ALL($3::uuid[])
         ORDER BY first",
    )
    .bind(user)
    .bind(since)
    .bind(special_purpose())
    .fetch_all(conn)
    .await
}

/// A star for a blind jump to come out at: placed, an act, not where the ship
/// already is, unheard by this person, and with no neighbour they have heard
/// -- a sector they have no thread into. Drawn at random, or `None` when a
/// number of draws found nowhere.
async fn uncharted(conn: &mut PgConnection, user: i32, from: Uuid) -> sqlx::Result<Option<Uuid>> {
    let opened: HashSet<i32> = crate::fog::opened(conn, user).await?.into_iter().map(|star| star.id).collect();
    let span = sqlx::query_as::<_, (Option<i32>, Option<i32>)>(
        "SELECT min(artist_id), max(artist_id) FROM artist_position
         WHERE layout_id = (SELECT id FROM sky_layout ORDER BY created_at DESC LIMIT 1)",
    )
    .fetch_one(&mut *conn)
    .await?;
    let (Some(low), Some(high)) = span else {
        return Ok(None);
    };

    for _ in 0..DRAWS {
        // A run of placed stars from a random point in the canon's keys, which
        // follow the order of the import and not the map, so the run is
        // scattered across the sky. Wrapping round to the lowest key when the
        // run reaches the highest, so the stars at the end of the keys are as
        // likely as any.
        let start = rand::random_range(low..=high);
        let mut candidates = run_of_stars(conn, start, CANDIDATES).await?;
        let short = CANDIDATES - i64::try_from(candidates.len()).unwrap_or(CANDIDATES);
        if short > 0 && start > low {
            candidates.extend(run_of_stars(conn, low, short).await?.into_iter().filter(|(id, _, _)| *id < start));
        }
        let fit: Vec<Uuid> = candidates
            .into_iter()
            .filter(|(id, mbid, around)| *mbid != from && !opened.contains(id) && !around.iter().any(|other| opened.contains(other)))
            .map(|(_, mbid, _)| mbid)
            .collect();
        if !fit.is_empty() {
            return Ok(Some(fit[rand::random_range(0..fit.len())]));
        }
    }
    Ok(None)
}

/// Which of these stars lie in a sector with no thread into it: none of their
/// neighbours on the sky shown is among `heard`.
pub(crate) async fn uncharted_among(conn: &mut PgConnection, heard: &HashSet<i32>, stars: &[i32]) -> sqlx::Result<HashSet<i32>> {
    let rows: Vec<(i32, Vec<i32>)> = sqlx::query_as(
        "WITH shown AS MATERIALIZED (
             SELECT metric_id FROM sky_layout ORDER BY created_at DESC LIMIT 1
         )
         SELECT star.id,
                ARRAY(
                    SELECT e.target_id FROM artist_similarity e
                    WHERE e.metric_id = shown.metric_id AND e.source_id = star.id
                    UNION ALL
                    SELECT e.source_id FROM artist_similarity e
                    WHERE e.metric_id = shown.metric_id AND e.target_id = star.id
                )
         FROM shown, unnest($1::int[]) AS star (id)",
    )
    .bind(stars)
    .fetch_all(conn)
    .await?;
    Ok(rows
        .into_iter()
        .filter(|(_, around)| !around.iter().any(|other| heard.contains(other)))
        .map(|(id, _)| id)
        .collect())
}

/// Up to `limit` placed acts from the key `start` on, in key order, each with
/// every neighbour it has on the sky shown.
async fn run_of_stars(conn: &mut PgConnection, start: i32, limit: i64) -> sqlx::Result<Vec<(i32, Uuid, Vec<i32>)>> {
    sqlx::query_as(
        "WITH shown AS MATERIALIZED (
             SELECT id, metric_id FROM sky_layout ORDER BY created_at DESC LIMIT 1
         )
         SELECT a.id, a.mbid,
                ARRAY(
                    SELECT e.target_id FROM artist_similarity e
                    WHERE e.metric_id = shown.metric_id AND e.source_id = a.id
                    UNION ALL
                    SELECT e.source_id FROM artist_similarity e
                    WHERE e.metric_id = shown.metric_id AND e.target_id = a.id
                )
         FROM shown
         JOIN artist_position p ON p.layout_id = shown.id AND p.artist_id >= $1
         JOIN artist a ON a.id = p.artist_id
         WHERE a.mbid <> ALL($2::uuid[])
         ORDER BY p.artist_id
         LIMIT $3",
    )
    .bind(start)
    .bind(special_purpose())
    .bind(limit)
    .fetch_all(conn)
    .await
}

#[cfg(test)]
mod tests;
