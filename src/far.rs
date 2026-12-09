//! The far instruments: what a person can learn of the dark without going
//! there.
//!
//! Three of them, each answering its own question and each limited by its own
//! thing, so none makes another pointless:
//!
//! - **The telescope** says *what is there* (bank 19). A look shows a field of
//!   [`FIELD`] layout units around where it was aimed: the names of the region
//!   and the threads between its brightest stars, with no star named. It is
//!   limited by light: each look costs [`LOOK_PRICE`].
//! - **A probe** says *who is there* (bank 31). It reads the star it was aimed
//!   at and that star's strongest unheard neighbours, one an hour and no more
//!   than [`READS`], whether or not anybody is looking. It is limited by time,
//!   and by how many the bay sends out at once.
//! - **The radio from the dark** says *what it sounds like* (bank 18): a
//!   random playable star of a sector the person has no thread into, picked up
//!   by the antenna. It is limited by the way there: the browser plays it
//!   faintly until the listener has walked to it, and nothing of it is kept.
//!
//! **None of them opens a star.** Listening does (ADR 0026); these say where
//! listening might be worth it. Everything kept names stars by `MusicBrainz` id,
//! and everything shown is read from the sky on show, so a new canon moves
//! what was seen along with the stars. See ADR 0036.

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex, PoisonError};

use sqlx::{Connection, PgConnection};
use time::{Duration, OffsetDateTime};
use uuid::Uuid;

use crate::api::listening::{LayoutKey, Station, Tuning, latest_layout};
use crate::economy::Item;
use crate::import::special::special_purpose;

/// How far around its star a look reaches, in layout units.
///
/// Measured on two skies of 100,000 stars, one 2,700 units across and one
/// 5,200: a field is under one part in a hundred of either, holds 1,300 stars
/// or 580 on the median, and has a name written in it more often than not. An
/// open star's light reaches 14.
pub const FIELD: f32 = 120.0;
/// What a look costs, in light: a third to a half of what a couple of hours of
/// listening gathers, so looking is a choice and not a sweep.
pub const LOOK_PRICE: i32 = 100;
/// The brightest stars of a field that are joined, and the most threads
/// between them that are shown, the strongest. Measured on the whole canon:
/// forty stars have 114 threads between them on the median, and all of them
/// drawn are a smear and not a shape.
const HUBS: i64 = 40;
const THREADS: i64 = 60;

/// The most stars a probe reads, and so the hours it is out.
pub const READS: usize = 8;
/// How many of a star's neighbours, strongest first, are looked through for
/// something to read. The average star has about fifty.
const SECTOR_SCAN: i64 = 500;

/// How many stars a signal carries, the one tuned in and those behind it for
/// when its channel will not play: as many as the signal of the day.
const SIGNALS: usize = 5;
/// Playable stars looked at in one draw of the radio, and the draws made
/// before it settles for a star merely unheard. Draws are small because each
/// star looked at is a read of all its neighbours, a third of a second for
/// sixty-four of them; and nearly everybody's first sixteen hold five in the
/// dark.
const CANDIDATES: usize = 16;
const DRAWS: usize = 32;

/// Why a far instrument did not do what was asked.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refusal {
    /// Only a person with a ship -- the exploration mode, its expedition begun
    /// -- has the instruments, and a dark to point them at.
    NoShip,
    /// No star within a field of where it was aimed.
    NothingThere,
    /// A look taken before shows most of the same field.
    SeenAlready,
    /// The balance of light is less than a look costs.
    LightShort,
    /// The ship carries no probe bay.
    NoProbe,
    /// Every probe the bay can send is out.
    ProbesOut,
    /// Everything in that sector is heard, or read already.
    NothingToRead,
    /// The ship carries no antenna.
    NoAntenna,
}

/// The star an instrument is pointed at.
#[derive(Debug, Clone, Copy, PartialEq)]
struct Aimed {
    id: i32,
    mbid: Uuid,
    x: f32,
    y: f32,
}

/// The placed act nearest to a place on the sky on show, or `None` with none
/// within a field of it.
///
/// What was aimed at is kept as a star and not as a place, because places
/// belong to a layout and a person's record has to outlive it.
async fn aim(conn: &mut PgConnection, x: f32, y: f32) -> sqlx::Result<Option<Aimed>> {
    let row = sqlx::query_as::<_, (i32, Uuid, f32, f32)>(
        "SELECT a.id, a.mbid, p.x, p.y
         FROM artist_position p
         JOIN artist a ON a.id = p.artist_id
         WHERE p.layout_id = (SELECT id FROM sky_layout ORDER BY created_at DESC LIMIT 1)
           AND p.x BETWEEN $1 - $3 AND $1 + $3
           AND p.y BETWEEN $2 - $3 AND $2 + $3
           AND (p.x - $1) * (p.x - $1) + (p.y - $2) * (p.y - $2) <= $3 * $3
           AND a.mbid <> ALL($4::uuid[])
         ORDER BY (p.x - $1) * (p.x - $1) + (p.y - $2) * (p.y - $2), a.id
         LIMIT 1",
    )
    .bind(x)
    .bind(y)
    .bind(FIELD)
    .bind(special_purpose())
    .fetch_optional(conn)
    .await?;
    Ok(row.map(|(id, mbid, x, y)| Aimed { id, mbid, x, y }))
}

/// Holds the person's profile for the transaction, as a flight and a purchase
/// do, so two tabs cannot spend the same light or send the same probe; and
/// says whether they have a ship at all.
async fn hold(conn: &mut PgConnection, user: i32) -> sqlx::Result<bool> {
    sqlx::query("SELECT 1 FROM user_profile WHERE user_id = $1 FOR UPDATE")
        .bind(user)
        .execute(&mut *conn)
        .await?;
    crate::ship::has_ship(conn, user).await
}

// ------------------------------------------------------------- the telescope

/// A thread between two stars of a field: `[x, y, x, y]`. Places and nothing
/// else, because a look does not say who is there.
pub type Thread = [f32; 4];

/// A look, as the sky on show has it.
#[derive(Debug, Clone, PartialEq)]
pub struct Look {
    /// The middle of the field: where the star it was anchored at is now.
    pub x: f32,
    pub y: f32,
    pub threads: Vec<Thread>,
    pub looked_at: OffsetDateTime,
}

/// The looks this person has taken, oldest first, or `None` without a ship.
/// A look whose star the sky on show does not hold is left out of it, and
/// comes back with a canon that does.
pub async fn looks(conn: &mut PgConnection, shapes: &Shapes, user: i32) -> sqlx::Result<Option<Vec<Look>>> {
    if !crate::ship::has_ship(conn, user).await? {
        return Ok(None);
    }
    let anchors = anchors(conn, user).await?;
    let ids: Vec<i32> = anchors.iter().map(|(star, _)| star.id).collect();
    let mut threads = shapes.around(conn, &ids).await?;
    Ok(Some(
        anchors
            .into_iter()
            .map(|(star, looked_at)| Look {
                x: star.x,
                y: star.y,
                // Two looks merged onto one star show one field: the first of
                // them carries it.
                threads: threads.remove(&star.id).unwrap_or_default(),
                looked_at,
            })
            .collect(),
    ))
}

/// The stars this person's looks are anchored at, where the sky on show puts
/// them.
async fn anchors(conn: &mut PgConnection, user: i32) -> sqlx::Result<Vec<(Aimed, OffsetDateTime)>> {
    let rows = sqlx::query_as::<_, (i32, Uuid, f32, f32, OffsetDateTime)>(
        "SELECT a.id, a.mbid, p.x, p.y, l.looked_at
         FROM telescope_look l
         JOIN artist a ON a.mbid = l.star_mbid
         JOIN artist_position p ON p.artist_id = a.id
             AND p.layout_id = (SELECT id FROM sky_layout ORDER BY created_at DESC LIMIT 1)
         WHERE l.user_id = $1
         ORDER BY l.looked_at, l.id",
    )
    .bind(user)
    .fetch_all(conn)
    .await?;
    Ok(rows.into_iter().map(|(id, mbid, x, y, at)| (Aimed { id, mbid, x, y }, at)).collect())
}

/// The shapes of the fields looked at so far, held between requests.
///
/// A shape belongs to the sky and not to the person looking: it is the same for
/// everybody and changes only with the layout, while working one out reads
/// every star of its field with its listeners -- nine milliseconds each, and a
/// listener of some months has a hundred. So each is worked out once while
/// the server runs. They grow by no more than one for every look paid for.
#[derive(Clone, Default)]
pub struct Shapes(Arc<Mutex<Held>>);

/// The layout the shapes were read from, and each by its star. A star with no
/// thread in its field is here too, or it would be worked out every time.
#[derive(Default)]
struct Held {
    layout: Option<LayoutKey>,
    by_star: HashMap<i32, Vec<Thread>>,
}

impl Shapes {
    /// The shape around each of these stars, read for those not held yet.
    async fn around(&self, conn: &mut PgConnection, stars: &[i32]) -> sqlx::Result<HashMap<i32, Vec<Thread>>> {
        let layout = latest_layout(conn).await?;
        let mut shapes: HashMap<i32, Vec<Thread>> = {
            let held = self.0.lock().unwrap_or_else(PoisonError::into_inner);
            if held.layout == layout {
                stars.iter().filter_map(|star| Some((*star, held.by_star.get(star)?.clone()))).collect()
            } else {
                HashMap::new()
            }
        };
        let missing: Vec<i32> = stars.iter().copied().filter(|star| !shapes.contains_key(star)).collect();
        if missing.is_empty() {
            return Ok(shapes);
        }
        // The lock is not held over the read: two people meeting the same new
        // field at once work it out twice, and nobody else waits for them.
        let mut read = threads(conn, &missing).await?;
        let mut held = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        if held.layout != layout {
            *held = Held {
                layout,
                by_star: HashMap::new(),
            };
        }
        for star in missing {
            let shape = read.remove(&star).unwrap_or_default();
            held.by_star.insert(star, shape.clone());
            shapes.insert(star, shape);
        }
        Ok(shapes)
    }
}

/// The shape of the field around each of these stars: the strongest threads
/// between its brightest stars, by the similarity the sky was laid out from.
async fn threads(conn: &mut PgConnection, around: &[i32]) -> sqlx::Result<HashMap<i32, Vec<Thread>>> {
    let mut shapes: HashMap<i32, Vec<Thread>> = HashMap::new();
    let rows = sqlx::query_as::<_, (i32, f32, f32, f32, f32)>(
        "WITH shown AS MATERIALIZED (
             SELECT id, metric_id FROM sky_layout ORDER BY created_at DESC LIMIT 1
         ),
         hub AS MATERIALIZED (
             SELECT c.artist_id AS look, near.artist_id, near.x, near.y
             FROM shown
             JOIN artist_position c ON c.layout_id = shown.id AND c.artist_id = ANY($1)
             CROSS JOIN LATERAL (
                 SELECT p.artist_id, p.x, p.y
                 FROM artist_position p
                 JOIN artist a ON a.id = p.artist_id
                 LEFT JOIN artist_listeners al ON al.artist_id = p.artist_id
                 WHERE p.layout_id = shown.id
                   AND p.x BETWEEN c.x - $2 AND c.x + $2
                   AND p.y BETWEEN c.y - $2 AND c.y + $2
                   AND (p.x - c.x) * (p.x - c.x) + (p.y - c.y) * (p.y - c.y) <= $2 * $2
                   AND a.mbid <> ALL($3::uuid[])
                 ORDER BY COALESCE(al.listeners, 0) DESC, p.artist_id
                 LIMIT $4
             ) near
         ),
         thread AS (
             SELECT s.look, s.x AS from_x, s.y AS from_y, t.x AS to_x, t.y AS to_y,
                    row_number() OVER (PARTITION BY s.look ORDER BY e.score DESC, e.source_id, e.target_id) AS place
             FROM shown
             JOIN hub s ON true
             JOIN artist_similarity e ON e.metric_id = shown.metric_id AND e.source_id = s.artist_id
             JOIN hub t ON t.look = s.look AND t.artist_id = e.target_id
         )
         SELECT look, from_x, from_y, to_x, to_y FROM thread WHERE place <= $5 ORDER BY look, place",
    )
    .bind(around)
    .bind(FIELD)
    .bind(special_purpose())
    .bind(HUBS)
    .bind(THREADS)
    .fetch_all(conn)
    .await?;
    for (look, from_x, from_y, to_x, to_y) in rows {
        shapes.entry(look).or_default().push([from_x, from_y, to_x, to_y]);
    }
    Ok(shapes)
}

/// Whether a field around one place shows most of what a field around another
/// already did: their middles closer than half a field.
fn same_field(a: (f32, f32), b: (f32, f32)) -> bool {
    (a.0 - b.0).hypot(a.1 - b.1) < FIELD / 2.0
}

/// Looks through the telescope at a place on the sky, and pays for it.
pub async fn look(conn: &mut PgConnection, shapes: &Shapes, user: i32, x: f32, y: f32) -> sqlx::Result<Result<Look, Refusal>> {
    let mut tx = conn.begin().await?;
    if !hold(&mut tx, user).await? {
        return Ok(Err(Refusal::NoShip));
    }
    let Some(star) = aim(&mut tx, x, y).await? else {
        return Ok(Err(Refusal::NothingThere));
    };
    // Refused before anything is paid: a field seen once is kept, and paying
    // for it again would buy nothing.
    if anchors(&mut tx, user)
        .await?
        .iter()
        .any(|(seen, _)| seen.id == star.id || same_field((seen.x, seen.y), (star.x, star.y)))
    {
        return Ok(Err(Refusal::SeenAlready));
    }
    if crate::economy::read(&mut tx, user).await?.light.balance() < i64::from(LOOK_PRICE) {
        return Ok(Err(Refusal::LightShort));
    }
    let looked_at: OffsetDateTime = sqlx::query_scalar("INSERT INTO telescope_look (user_id, star_mbid, price) VALUES ($1, $2, $3) RETURNING looked_at")
        .bind(user)
        .bind(star.mbid)
        .bind(LOOK_PRICE)
        .fetch_one(&mut *tx)
        .await?;
    let threads = shapes.around(&mut tx, &[star.id]).await?.remove(&star.id).unwrap_or_default();
    tx.commit().await?;
    Ok(Ok(Look {
        x: star.x,
        y: star.y,
        threads,
        looked_at,
    }))
}

// ---------------------------------------------------------------- the probes

/// A probe in the log, with the stars it set out to read.
#[derive(Debug, Clone, PartialEq)]
pub struct Probe {
    pub id: i32,
    /// Where the star it was aimed at is now, when the sky on show holds it.
    pub place: Option<(f32, f32)>,
    /// In the order it reads them.
    pub reads: Vec<Uuid>,
    pub launched_at: OffsetDateTime,
}

impl Probe {
    /// How many of its stars it has read by this moment: one for each whole
    /// hour it has been out.
    pub fn read_by(&self, now: OffsetDateTime) -> usize {
        usize::try_from((now - self.launched_at).whole_hours()).map_or(0, |hours| hours.min(self.reads.len()))
    }

    /// When it reads the star at this place in its list, counted from one.
    fn read_at(&self, place: usize) -> OffsetDateTime {
        self.launched_at + Duration::hours(i64::try_from(place).unwrap_or(i64::MAX))
    }

    /// When it reads the next star, or `None` once it has read them all.
    pub fn next_at(&self, now: OffsetDateTime) -> Option<OffsetDateTime> {
        let read = self.read_by(now);
        (read < self.reads.len()).then(|| self.read_at(read + 1))
    }

    /// When it is back, and the bay can send it again: with the last star.
    pub fn back_at(&self) -> OffsetDateTime {
        self.read_at(self.reads.len())
    }

    pub fn is_out(&self, now: OffsetDateTime) -> bool {
        self.back_at() > now
    }
}

/// A star a probe has read: who it is, and where.
#[derive(Debug, Clone, PartialEq)]
pub struct Reading {
    pub id: i32,
    pub mbid: Uuid,
    pub name: String,
    pub x: f32,
    pub y: f32,
    /// The probe that read it.
    pub probe: i32,
    pub read_at: OffsetDateTime,
}

/// The bay, the log of probes and what they have read by now.
#[derive(Debug, Clone, PartialEq)]
pub struct Probes {
    /// How many can be out at once; none before the bay is bought.
    pub bays: i64,
    /// Oldest first.
    pub log: Vec<Probe>,
    /// Every star read so far that the sky on show holds, in the order they
    /// were read. What is still to be read is not here.
    pub readings: Vec<Reading>,
}

/// This person's probes as they stand at `now`, or `None` without a ship.
pub async fn probes(conn: &mut PgConnection, user: i32, now: OffsetDateTime) -> sqlx::Result<Option<Probes>> {
    if !crate::ship::has_ship(conn, user).await? {
        return Ok(None);
    }
    let bays = crate::economy::owned(conn, user).await?.probes();
    let log = log(conn, user).await?;
    let mut read: Vec<(Uuid, i32, OffsetDateTime)> = log
        .iter()
        .flat_map(|probe| (1..=probe.read_by(now)).map(|place| (probe.reads[place - 1], probe.id, probe.read_at(place))))
        .collect();
    read.sort_by_key(|(_, probe, at)| (*at, *probe));

    let stars: Vec<Uuid> = read.iter().map(|(mbid, _, _)| *mbid).collect();
    let placed: HashMap<Uuid, (i32, String, f32, f32)> = sqlx::query_as::<_, (Uuid, i32, String, f32, f32)>(
        "SELECT a.mbid, a.id, a.name, p.x, p.y
         FROM artist a
         JOIN artist_position p ON p.artist_id = a.id
             AND p.layout_id = (SELECT id FROM sky_layout ORDER BY created_at DESC LIMIT 1)
         WHERE a.mbid = ANY($1)",
    )
    .bind(&stars)
    .fetch_all(conn)
    .await?
    .into_iter()
    .map(|(mbid, id, name, x, y)| (mbid, (id, name, x, y)))
    .collect();

    // Once each, at the first time it was read: a merge can leave one star in
    // a list twice.
    let mut named = HashSet::new();
    let readings = read
        .into_iter()
        .filter(|(mbid, _, _)| named.insert(*mbid))
        .filter_map(|(mbid, probe, read_at)| {
            placed.get(&mbid).map(|(id, name, x, y)| Reading {
                id: *id,
                mbid,
                name: name.clone(),
                x: *x,
                y: *y,
                probe,
                read_at,
            })
        })
        .collect();
    Ok(Some(Probes { bays, log, readings }))
}

/// Every probe this person has sent, oldest first.
async fn log(conn: &mut PgConnection, user: i32) -> sqlx::Result<Vec<Probe>> {
    let rows = sqlx::query_as::<_, (i32, Vec<Uuid>, OffsetDateTime, Option<f32>, Option<f32>)>(
        "SELECT b.id, b.reads, b.launched_at, p.x, p.y
         FROM probe b
         LEFT JOIN artist a ON a.mbid = b.star_mbid
         LEFT JOIN artist_position p ON p.artist_id = a.id
             AND p.layout_id = (SELECT id FROM sky_layout ORDER BY created_at DESC LIMIT 1)
         WHERE b.user_id = $1
         ORDER BY b.launched_at, b.id",
    )
    .bind(user)
    .fetch_all(conn)
    .await?;
    Ok(rows
        .into_iter()
        .map(|(id, reads, launched_at, x, y)| Probe {
            id,
            place: x.zip(y),
            reads,
            launched_at,
        })
        .collect())
}

/// Sends a probe to the sector of the star nearest to a place on the sky.
///
/// What it will read is settled here: the star it is aimed at, then that
/// star's neighbours from the strongest down, leaving out what the person has
/// heard and what an earlier probe has read or is on its way to. So a second
/// probe to the same sector reads on from where the first stopped.
pub async fn launch(conn: &mut PgConnection, user: i32, x: f32, y: f32, now: OffsetDateTime) -> sqlx::Result<Result<(), Refusal>> {
    let mut tx = conn.begin().await?;
    if !hold(&mut tx, user).await? {
        return Ok(Err(Refusal::NoShip));
    }
    let bays = crate::economy::owned(&mut tx, user).await?.probes();
    if bays == 0 {
        return Ok(Err(Refusal::NoProbe));
    }
    let log = log(&mut tx, user).await?;
    let out = log.iter().filter(|probe| probe.is_out(now)).count();
    if i64::try_from(out).unwrap_or(i64::MAX) >= bays {
        return Ok(Err(Refusal::ProbesOut));
    }
    let Some(star) = aim(&mut tx, x, y).await? else {
        return Ok(Err(Refusal::NothingThere));
    };

    let heard: HashSet<i32> = crate::fog::opened(&mut tx, user).await?.into_iter().map(|star| star.id).collect();
    let read: HashSet<Uuid> = log.into_iter().flat_map(|probe| probe.reads).collect();
    let sector = crate::ship::routes(&mut tx, star.id, SECTOR_SCAN).await?;
    let reads: Vec<Uuid> = std::iter::once((star.id, star.mbid))
        .chain(sector.into_iter().map(|near| (near.id, near.mbid)))
        .filter(|(id, mbid)| !heard.contains(id) && !read.contains(mbid))
        .map(|(_, mbid)| mbid)
        .take(READS)
        .collect();
    if reads.is_empty() {
        return Ok(Err(Refusal::NothingToRead));
    }
    sqlx::query("INSERT INTO probe (user_id, star_mbid, reads, launched_at) VALUES ($1, $2, $3, $4)")
        .bind(user)
        .bind(star.mbid)
        .bind(&reads)
        .bind(now)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(Ok(()))
}

// ----------------------------------------------------- the radio from the dark

/// Tunes the antenna to the dark: playable stars this person has not heard,
/// the one to play first and those behind it for when it will not.
///
/// From sectors they have no thread into, as a blind jump comes out in one,
/// for as long as the draws find any. Someone who has been nearly everywhere
/// is given stars merely unheard rather than silence. Empty when they have
/// heard everything that can play.
pub async fn tune_in(conn: &mut PgConnection, user: i32, tuning: Option<&Tuning>) -> sqlx::Result<Result<Vec<Station>, Refusal>> {
    if !crate::ship::has_ship(conn, user).await? {
        return Ok(Err(Refusal::NoShip));
    }
    if !crate::economy::owned(conn, user).await?.has(Item::Antenna) {
        return Ok(Err(Refusal::NoAntenna));
    }
    let Some(tuning) = tuning else {
        return Ok(Ok(Vec::new()));
    };
    let heard: HashSet<i32> = crate::fog::opened(conn, user).await?.into_iter().map(|star| star.id).collect();
    let mut dark: Vec<Station> = Vec::new();
    let mut unheard: Vec<Station> = Vec::new();
    // One shuffle walked in runs, so no star is looked at twice.
    for run in tuning.draw(CANDIDATES * DRAWS).chunks(CANDIDATES) {
        let ids: Vec<i32> = run.iter().map(|star| star.id).filter(|id| !heard.contains(id)).collect();
        let uncharted = crate::ship::uncharted_among(conn, &heard, &ids).await?;
        for star in run.iter().filter(|star| !heard.contains(&star.id)) {
            if uncharted.contains(&star.id) {
                dark.push(star.clone());
            } else {
                unheard.push(star.clone());
            }
        }
        if dark.len() >= SIGNALS {
            break;
        }
    }
    Ok(Ok(dark.into_iter().chain(unheard).take(SIGNALS).collect()))
}

#[cfg(test)]
mod tests;
