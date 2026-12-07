//! The board of the day: the contracts the game hands a person with a ship
//! every day (bank 36), some of them given by the stations of the star the
//! ship stands at (bank 32).
//!
//! A day's board holds as many contracts as the ship's hold carries: one, and
//! one more for each stage of the hold. They are issued the first time the
//! board is read that day -- once, whoever reads it, by the database's unique
//! place for each slot -- and they are about where the ship is:
//!
//! - the first, a **sector**: open three new stars around the star the ship
//!   stands at, or around one of its routes when that neighbourhood is heard
//!   already;
//! - the second, a **station**: open two new stars of the roster of a label
//!   the star released on, or of the scene it comes from;
//! - the third, another sector, around the next of the routes.
//!
//! Each pays [`REWARD`] research once fulfilled, and is open until the day
//! ends at midnight UTC. See ADR 0035.

use std::collections::HashSet;

use sqlx::PgConnection;
use time::Date;
use uuid::Uuid;

use super::{StationKind, roster, sector};
use crate::expedition::Port;
use crate::ship::Route;

/// New stars a sector contract of the day asks for: the expedition's three.
pub const SECTOR_GOAL: usize = 3;
/// New stars a station contract asks for. Fewer than a sector, because a
/// roster has no echoes on the sky pointing into it: the dossier is the way.
pub const STATION_GOAL: usize = 2;
/// The research a contract pays once fulfilled.
pub const REWARD: i16 = 10;
/// How many of a star's labels, most releases first, are looked at for a
/// station with something left to open.
const LABELS_TRIED: i64 = 5;

/// A contract today's board already holds: its slot, its kind, the star it is
/// about, and the label or scene of a station.
type Taken = (i16, String, Uuid, Option<i32>, Option<i32>);

/// A contract to issue.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Offer {
    Sector { star: Uuid, goal: i16 },
    Station { star: Uuid, kind: StationKind, id: i32, goal: i16 },
}

/// What a slot of the board offers first. Slot one is the station's; the
/// rest are sectors, and a station with nothing to offer gives way to one.
fn wants_station(slot: i16) -> bool {
    slot == 1
}

/// How many new stars to ask for, out of how many are left: the goal, or what
/// is left when that is fewer, and nothing to offer when nothing is left.
fn goal_of(unopened: usize, wanted: usize) -> Option<i16> {
    (unopened > 0).then(|| i16::try_from(unopened.min(wanted)).unwrap_or(0))
}

/// Issues the contracts of `day` this person's board does not hold yet. A
/// person without a ship has no board.
pub async fn issue(conn: &mut PgConnection, user: i32, day: Date) -> sqlx::Result<()> {
    let Some((here, routes)) = crate::ship::whereabouts(conn, user).await? else {
        return Ok(());
    };
    let slots = crate::economy::owned(conn, user).await?.contracts_per_day();
    let taken: Vec<Taken> = sqlx::query_as("SELECT slot, kind, star_mbid, label_id, scene_qid FROM contract WHERE user_id = $1 AND day = $2")
        .bind(user)
        .bind(day)
        .fetch_all(&mut *conn)
        .await?;
    if taken.len() >= usize::try_from(slots).unwrap_or(0) {
        return Ok(());
    }
    // What today's board is already about, and the home sector while the
    // expedition's first contract still asks for it, so no two contracts ask
    // for the same thing.
    let home: Vec<Uuid> = sqlx::query_scalar("SELECT star_mbid FROM contract WHERE user_id = $1 AND kind = 'home_sector' AND done_at IS NULL")
        .bind(user)
        .fetch_all(&mut *conn)
        .await?;
    let mut sectors: HashSet<Uuid> = taken.iter().filter(|row| row.1 == "sector").map(|row| row.2).chain(home).collect();
    let mut stations: HashSet<(Option<i32>, Option<i32>)> = taken.iter().filter(|row| row.1 == "station").map(|row| (row.3, row.4)).collect();
    let filled: HashSet<i16> = taken.iter().map(|row| row.0).collect();

    for slot in (0..slots).filter(|slot| !filled.contains(slot)) {
        let mut offer = None;
        if wants_station(slot) {
            offer = station_offer(conn, user, &here, &stations).await?;
        }
        if offer.is_none() {
            offer = sector_offer(conn, user, &here, &routes, &sectors).await?;
        }
        let Some(offer) = offer else { continue };
        match offer {
            Offer::Sector { star, .. } => {
                sectors.insert(star);
            }
            Offer::Station { kind, id, .. } => {
                stations.insert(match kind {
                    StationKind::Label => (Some(id), None),
                    StationKind::Scene => (None, Some(id)),
                });
            }
        }
        write(conn, user, day, slot, offer).await?;
    }
    Ok(())
}

/// A sector with something left to open: around the star the ship stands at,
/// or else around its routes in the order they rank, skipping the sectors the
/// board is already about.
async fn sector_offer(conn: &mut PgConnection, user: i32, here: &Port, routes: &[Route], taken: &HashSet<Uuid>) -> sqlx::Result<Option<Offer>> {
    let mut candidates: Vec<(i32, Uuid)> = Vec::with_capacity(routes.len() + 1);
    if let (Some(id), Some(_)) = (here.id, here.x) {
        candidates.push((id, here.mbid));
    }
    candidates.extend(routes.iter().map(|route| (route.id, route.mbid)));
    for (id, mbid) in candidates.into_iter().filter(|(_, mbid)| !taken.contains(mbid)) {
        let unopened = sector(conn, user, id).await?.iter().filter(|(_, first)| first.is_none()).count();
        if let Some(goal) = goal_of(unopened, SECTOR_GOAL) {
            return Ok(Some(Offer::Sector { star: mbid, goal }));
        }
    }
    Ok(None)
}

/// A station of the star the ship stands at with something left to open: a
/// label it released on, most releases first, or else the scene it comes
/// from.
async fn station_offer(conn: &mut PgConnection, user: i32, here: &Port, taken: &HashSet<(Option<i32>, Option<i32>)>) -> sqlx::Result<Option<Offer>> {
    let Some(artist) = here.id else {
        return Ok(None);
    };
    let labels: Vec<i32> = sqlx::query_scalar("SELECT label_id FROM label_artist WHERE artist_id = $1 ORDER BY releases DESC, label_id LIMIT $2")
        .bind(artist)
        .bind(LABELS_TRIED)
        .fetch_all(&mut *conn)
        .await?;
    let scene: Option<i32> = sqlx::query_scalar("SELECT origin_qid FROM artist_fact WHERE artist_id = $1")
        .bind(artist)
        .fetch_optional(&mut *conn)
        .await?
        .flatten();
    let candidates = labels
        .into_iter()
        .filter(|id| !taken.contains(&(Some(*id), None)))
        .map(|id| (StationKind::Label, id))
        .chain(scene.filter(|id| !taken.contains(&(None, Some(*id)))).map(|id| (StationKind::Scene, id)));
    for (kind, id) in candidates {
        let unopened = roster(conn, user, kind, id).await?.iter().filter(|(_, first)| first.is_none()).count();
        if let Some(goal) = goal_of(unopened, STATION_GOAL) {
            return Ok(Some(Offer::Station {
                star: here.mbid,
                kind,
                id,
                goal,
            }));
        }
    }
    Ok(None)
}

/// Writes one contract of the day into its slot, unless the slot was filled
/// meanwhile by another reader of the same board.
async fn write(conn: &mut PgConnection, user: i32, day: Date, slot: i16, offer: Offer) -> sqlx::Result<()> {
    let (kind, star, goal, label, scene) = match offer {
        Offer::Sector { star, goal } => ("sector", star, goal, None, None),
        Offer::Station { star, kind, id, goal } => match kind {
            StationKind::Label => ("station", star, goal, Some(id), None),
            StationKind::Scene => ("station", star, goal, None, Some(id)),
        },
    };
    sqlx::query(
        "INSERT INTO contract (user_id, kind, star_mbid, goal, reward, day, slot, label_id, scene_qid)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (user_id, day, slot) WHERE day IS NOT NULL DO NOTHING",
    )
    .bind(user)
    .bind(kind)
    .bind(star)
    .bind(goal)
    .bind(REWARD)
    .bind(day)
    .bind(slot)
    .bind(label)
    .bind(scene)
    .execute(conn)
    .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_goal_is_what_is_asked_or_what_is_left() {
        assert_eq!(goal_of(10, SECTOR_GOAL), Some(3));
        assert_eq!(goal_of(2, SECTOR_GOAL), Some(2));
        assert_eq!(goal_of(0, SECTOR_GOAL), None, "a neighbourhood heard whole offers nothing");
        assert_eq!(goal_of(1, STATION_GOAL), Some(1));
    }

    #[test]
    fn the_second_slot_is_the_stations() {
        assert!(!wants_station(0));
        assert!(wants_station(1));
        assert!(!wants_station(2));
    }
}
