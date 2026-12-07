use sqlx::PgPool;
use sqlx::postgres::PgPoolOptions;

use super::*;

fn id(n: u128) -> Uuid {
    Uuid::from_u128(n)
}

fn at(seconds: i64) -> OffsetDateTime {
    OffsetDateTime::from_unix_timestamp(seconds).unwrap()
}

// ------------------------------------------------------------------ fuel

#[test]
fn the_tank_is_full_until_the_ship_first_flies_whatever_was_heard() {
    assert_eq!(fuel(&[], &[]), TANK);
    assert_eq!(fuel(&[at(10), at(20), at(30)], &[]), TANK);
}

#[test]
fn a_flight_burns_what_it_cost_and_a_new_star_tops_the_tank_up_by_one() {
    // Full, then a blind jump and a hop: twelve less five.
    assert_eq!(fuel(&[], &[(at(100), BLIND), (at(200), HOP)]), TANK - BLIND - HOP);
    // Two new stars heard after the jump bring two back.
    assert_eq!(fuel(&[at(150), at(160)], &[(at(100), BLIND), (at(200), HOP)]), TANK - BLIND - HOP + 2);
}

#[test]
fn stars_heard_before_the_first_flight_found_the_tank_already_full() {
    // Heard before the ship ever flew: the tank could hold no more then.
    assert_eq!(fuel(&[at(10), at(20)], &[(at(100), BLIND)]), TANK - BLIND);
}

#[test]
fn the_tank_never_holds_more_than_it_can() {
    let heard: Vec<OffsetDateTime> = (0..40).map(|n| at(200 + n)).collect();
    assert_eq!(fuel(&heard, &[(at(100), HOP)]), TANK);
    // And what overflowed is not there to spend later: full, then three hops.
    assert_eq!(fuel(&heard, &[(at(100), HOP), (at(300), HOP), (at(301), HOP), (at(302), HOP)]), TANK - 3);
}

#[test]
fn the_tank_never_goes_below_empty() {
    // A log that a later canon made cost more than there was -- a merge can
    // take a new star back -- comes to an empty tank, not a debt.
    let flights: Vec<(OffsetDateTime, i16)> = (0..5).map(|n| (at(100 + n), BLIND)).collect();
    assert_eq!(fuel(&[], &flights), 0);
    // And the next star after it is one, not one less than a debt.
    assert_eq!(fuel(&[at(500)], &flights), 1);
}

#[test]
fn order_is_the_order_things_happened_in() {
    // Full, a jump to eight, three stars back to eleven, a jump to seven.
    let flights = [(at(100), BLIND), (at(300), BLIND)];
    assert_eq!(fuel(&[at(200), at(201), at(202)], &flights), 7);
    // The same three stars after the second jump: full, eight, four, seven.
    assert_eq!(fuel(&[at(400), at(401), at(402)], &flights), 7);
    // Heard between two jumps that ran the tank low, a star counts in full;
    // heard at the first jump's very moment, before it.
    let low = [(at(100), BLIND), (at(101), BLIND), (at(102), BLIND)];
    assert_eq!(fuel(&[at(100)], &low), 0);
    assert_eq!(fuel(&[at(101)], &low), 1);
}

// -------------------------------------------------------------- outcomes

#[test]
fn a_blind_jump_misfires_on_one_face_in_four_and_is_a_bonus_on_another() {
    let mut counts = [0_u32; 3];
    for roll in 0..=u8::MAX {
        match outcome_of(roll) {
            Outcome::Lost => counts[0] += 1,
            Outcome::Bonus => counts[1] += 1,
            Outcome::Arrived => counts[2] += 1,
        }
    }
    // A byte is 256 faces: 64 misfire, 64 are a bonus, 128 arrive.
    assert_eq!(counts, [64, 64, 128]);
}

#[test]
fn a_bonus_burns_nothing_and_a_misfire_burns_the_jump() {
    assert_eq!(cost_of(Kind::Blind, Outcome::Bonus), 0);
    assert_eq!(cost_of(Kind::Blind, Outcome::Lost), BLIND);
    assert_eq!(cost_of(Kind::Blind, Outcome::Arrived), BLIND);
    assert_eq!(cost_of(Kind::Hop, Outcome::Arrived), HOP);
}

#[test]
fn the_ship_stands_where_the_last_arrival_came_out() {
    let flight = |to: Option<Uuid>| Flight {
        kind: Kind::Blind,
        outcome: if to.is_some() { Outcome::Arrived } else { Outcome::Lost },
        from: id(1),
        to,
        cost: BLIND,
        at: at(0),
    };
    assert_eq!(standing(&[], id(1)), id(1), "home before any flight");
    assert_eq!(standing(&[flight(Some(id(2)))], id(1)), id(2));
    // A misfire leaves it where it was.
    assert_eq!(standing(&[flight(Some(id(2))), flight(None)], id(1)), id(2));
}

// -------------------------------------------------------------- database

/// A schema of its own inside a transaction that is rolled back: the tables
/// the ship reads, empty, whatever the database under the tests holds.
async fn sandbox(tx: &mut PgConnection) {
    let schema = format!("ship_{:016x}", rand::random::<u64>());
    sqlx::query(sqlx::AssertSqlSafe(format!("CREATE SCHEMA {schema}")))
        .execute(&mut *tx)
        .await
        .unwrap();
    for table in [
        "artist",
        "artist_redirect",
        "artist_fact",
        "artist_listeners",
        "artist_similarity",
        "artist_position",
        "sky_layout",
        "similarity_metric",
        "listen",
        "star_opening",
        "user_profile",
        "flight",
        "purchase",
    ] {
        sqlx::query(sqlx::AssertSqlSafe(format!(
            "CREATE TABLE {schema}.{table} (LIKE public.{table} INCLUDING ALL)"
        )))
        .execute(&mut *tx)
        .await
        .unwrap();
    }
    sqlx::query(sqlx::AssertSqlSafe(format!("SET LOCAL search_path TO {schema}")))
        .execute(&mut *tx)
        .await
        .unwrap();
    run(tx, "INSERT INTO similarity_metric (id, key, description) VALUES (1, 'm', 'd')").await;
    run(
        tx,
        "INSERT INTO sky_layout (id, key, frame, metric_id, description, seed) VALUES (1, 'first', 'first', 1, 'test', 1)",
    )
    .await;

    // The home port (1) and its routes: ten neighbours, the strongest first,
    // of which the two weakest (10, 11) are past the drive's reach. One more
    // neighbour is a special purpose artist, and one is off the sky.
    for n in 1..=11_u8 {
        star(tx, n.into(), &format!("Star {n}"), f32::from(n), 0.0).await;
    }
    for n in 2..=11_u8 {
        edge(tx, 1, n.into(), 1.0 - f32::from(n) / 100.0).await;
    }
    let various = Uuid::parse_str(crate::import::special::SPECIAL_PURPOSE[0]).unwrap();
    sqlx::query("INSERT INTO artist (id, mbid, name, sort_name) VALUES (50, $1, 'Various Artists', 'Various Artists')")
        .bind(various)
        .execute(&mut *tx)
        .await
        .unwrap();
    run(tx, "INSERT INTO artist_position (layout_id, artist_id, x, y) VALUES (1, 50, 50, 0)").await;
    edge(tx, 1, 50, 0.999).await;
    sqlx::query("INSERT INTO artist (id, mbid, name, sort_name) VALUES (51, $1, 'Off the sky', 'Off the sky')")
        .bind(id(51))
        .execute(&mut *tx)
        .await
        .unwrap();
    edge(tx, 1, 51, 0.998).await;

    // A sector of its own, with no thread to the first: 30 and its neighbour 31.
    star(tx, 30, "Far", 300.0, 300.0).await;
    star(tx, 31, "Farther", 310.0, 300.0).await;
    edge(tx, 30, 31, 0.5).await;
}

async fn run(tx: &mut PgConnection, sql: &str) {
    sqlx::query(sqlx::AssertSqlSafe(sql.to_string())).execute(tx).await.unwrap();
}

async fn star(tx: &mut PgConnection, artist: i32, name: &str, x: f32, y: f32) {
    sqlx::query("INSERT INTO artist (id, mbid, name, sort_name) VALUES ($1, $2, $3, $3)")
        .bind(artist)
        .bind(id(u128::try_from(artist).unwrap()))
        .bind(name)
        .execute(&mut *tx)
        .await
        .unwrap();
    sqlx::query("INSERT INTO artist_position (layout_id, artist_id, x, y) VALUES (1, $1, $2, $3)")
        .bind(artist)
        .bind(x)
        .bind(y)
        .execute(tx)
        .await
        .unwrap();
}

/// Stored once per pair, the smaller key first, as the import stores them.
async fn edge(tx: &mut PgConnection, a: i32, b: i32, score: f32) {
    sqlx::query("INSERT INTO artist_similarity (metric_id, source_id, target_id, score) VALUES (1, $1, $2, $3)")
        .bind(a.min(b))
        .bind(a.max(b))
        .bind(score)
        .execute(tx)
        .await
        .unwrap();
}

async fn profile(tx: &mut PgConnection, user: i32, mode: Option<&str>, home: Option<Uuid>) {
    sqlx::query("INSERT INTO user_profile (user_id, mode, home_port) VALUES ($1, $2, $3)")
        .bind(user)
        .bind(mode)
        .bind(home)
        .execute(tx)
        .await
        .unwrap();
}

async fn open(tx: &mut PgConnection, user: i32, mbid: Uuid, how: &str, when: &str) {
    sqlx::query(sqlx::AssertSqlSafe(format!(
        "INSERT INTO star_opening (user_id, artist_mbid, opened_at, how) VALUES ($1, $2, {when}, $3)"
    )))
    .bind(user)
    .bind(mbid)
    .bind(how)
    .execute(tx)
    .await
    .unwrap();
}

async fn listen(tx: &mut PgConnection, user: i32, mbid: Uuid, light: Option<i32>, when: &str) {
    let source = if light.is_some() { "listenbrainz" } else { "lastfm" };
    sqlx::query(sqlx::AssertSqlSafe(format!(
        "INSERT INTO listen (user_id, listened_at, recording, artist_mbids, seconds, light, minutes, source)
         VALUES ($1, {when}, gen_random_uuid(), ARRAY[$2]::uuid[], 200, $3, CASE WHEN $3::int IS NULL THEN NULL ELSE 3 END, $4)"
    )))
    .bind(user)
    .bind(mbid)
    .bind(light)
    .bind(source)
    .execute(tx)
    .await
    .unwrap();
}

/// A pool on the test database, or `None` with a note when there is none.
async fn database() -> Option<PgPool> {
    let _ = dotenvy::dotenv();
    let Ok(url) = std::env::var("LYRID_TEST_DATABASE_URL") else {
        eprintln!("LYRID_TEST_DATABASE_URL is not set; skipping the database half of the ship tests");
        return None;
    };
    let pool = PgPoolOptions::new()
        .max_connections(2)
        .connect(&url)
        .await
        .expect("the test database is reachable");
    sqlx::migrate!().run(&pool).await.expect("migrations apply");
    Some(pool)
}

#[tokio::test]
async fn only_an_explorer_whose_expedition_has_begun_has_a_ship() {
    let Some(pool) = database().await else { return };
    let mut tx = pool.begin().await.unwrap();
    sandbox(&mut tx).await;
    profile(&mut tx, 1, Some("explore"), None).await;
    profile(&mut tx, 2, Some("create"), Some(id(1))).await;
    profile(&mut tx, 3, None, None).await;
    for user in 1..=3 {
        assert_eq!(ship(&mut tx, user).await.unwrap(), None, "user {user}");
        assert_eq!(fly(&mut tx, user, Heading::Blind).await.unwrap(), Err(Refusal::NoShip), "user {user}");
    }

    profile(&mut tx, 4, Some("explore"), Some(id(1))).await;
    let ship = ship(&mut tx, 4).await.unwrap().expect("the expedition has begun");
    assert_eq!((ship.star.mbid, ship.star.name.as_deref()), (id(1), Some("Star 1")));
    assert_eq!((ship.fuel, ship.last), (TANK, None));
    tx.rollback().await.unwrap();
}

#[tokio::test]
async fn the_routes_are_the_strongest_neighbours_on_the_sky_and_nothing_else() {
    let Some(pool) = database().await else { return };
    let mut tx = pool.begin().await.unwrap();
    sandbox(&mut tx).await;
    profile(&mut tx, 1, Some("explore"), Some(id(1))).await;
    let routes: Vec<i32> = ship(&mut tx, 1).await.unwrap().unwrap().routes.iter().map(|route| route.id).collect();
    // Strongest first; not Various Artists, not the star off the sky, and not
    // the two weakest, which are past the drive's reach.
    assert_eq!(routes, [2, 3, 4, 5, 6, 7, 8, 9]);
    tx.rollback().await.unwrap();
}

#[tokio::test]
async fn a_hop_goes_along_a_route_and_burns_one() {
    let Some(pool) = database().await else { return };
    let mut tx = pool.begin().await.unwrap();
    sandbox(&mut tx).await;
    profile(&mut tx, 1, Some("explore"), Some(id(1))).await;

    // Past the reach, a stranger, and the star it already stands at.
    for far in [10, 30, 1] {
        assert_eq!(fly(&mut tx, 1, Heading::Hop(id(far))).await.unwrap(), Err(Refusal::NotARoute), "star {far}");
    }

    let flown = fly(&mut tx, 1, Heading::Hop(id(4))).await.unwrap().unwrap();
    assert_eq!(
        (flown.kind, flown.outcome, flown.from, flown.to, flown.cost),
        (Kind::Hop, Outcome::Arrived, id(1), Some(id(4)), HOP)
    );
    let ship = ship(&mut tx, 1).await.unwrap().unwrap();
    assert_eq!(ship.star.mbid, id(4));
    assert_eq!(ship.fuel, TANK - HOP);
    // From there, the way back is a route: the edge runs both ways.
    assert!(ship.routes.iter().any(|route| route.id == 1));
    tx.rollback().await.unwrap();
}

#[tokio::test]
async fn a_new_star_heard_refuels_and_an_old_one_or_a_file_does_not() {
    let Some(pool) = database().await else { return };
    let mut tx = pool.begin().await.unwrap();
    sandbox(&mut tx).await;
    profile(&mut tx, 1, Some("explore"), Some(id(1))).await;
    // Heard long ago, then again after the ship set off: not new.
    listen(&mut tx, 1, id(6), None, "now() - interval '1 year'").await;

    // Three hops at the transaction's moment, which is the start of the
    // sandbox's clock.
    fly(&mut tx, 1, Heading::Hop(id(2))).await.unwrap().unwrap();
    fly(&mut tx, 1, Heading::Hop(id(1))).await.unwrap().unwrap();
    fly(&mut tx, 1, Heading::Hop(id(3))).await.unwrap().unwrap();
    assert_eq!(ship(&mut tx, 1).await.unwrap().unwrap().fuel, TANK - 3);

    // Played here: new. Paid for while linked: new. The old star again, a
    // file's listen and the star an expedition was named from: none of them.
    // Nor a star a file named first and that was played here after: what
    // first heard it was the file.
    open(&mut tx, 1, id(7), "played", "now() + interval '1 minute'").await;
    listen(&mut tx, 1, id(8), Some(15), "now() + interval '2 minutes'").await;
    open(&mut tx, 1, id(6), "played", "now() + interval '3 minutes'").await;
    listen(&mut tx, 1, id(9), None, "now() + interval '4 minutes'").await;
    open(&mut tx, 1, id(11), "named", "now() + interval '5 minutes'").await;
    listen(&mut tx, 1, id(10), None, "now() + interval '6 minutes'").await;
    open(&mut tx, 1, id(10), "played", "now() + interval '7 minutes'").await;
    assert_eq!(ship(&mut tx, 1).await.unwrap().unwrap().fuel, TANK - 3 + 2);
    tx.rollback().await.unwrap();
}

#[tokio::test]
async fn a_flight_is_refused_when_the_tank_holds_less_than_it_costs() {
    let Some(pool) = database().await else { return };
    let mut tx = pool.begin().await.unwrap();
    sandbox(&mut tx).await;
    profile(&mut tx, 1, Some("explore"), Some(id(1))).await;
    // Ten burnt: two left, a hop's worth but not a jump's.
    sqlx::query("INSERT INTO flight (user_id, kind, from_mbid, to_mbid, outcome, cost) VALUES (1, 'blind', $1, NULL, 'lost', 10)")
        .bind(id(1))
        .execute(&mut *tx)
        .await
        .unwrap();
    assert_eq!(fly(&mut tx, 1, Heading::Blind).await.unwrap(), Err(Refusal::FuelShort));
    fly(&mut tx, 1, Heading::Hop(id(2))).await.unwrap().unwrap();
    fly(&mut tx, 1, Heading::Hop(id(1))).await.unwrap().unwrap();
    assert_eq!(fly(&mut tx, 1, Heading::Hop(id(2))).await.unwrap(), Err(Refusal::FuelShort));
    let ship = ship(&mut tx, 1).await.unwrap().unwrap();
    assert_eq!((ship.fuel, ship.star.mbid), (0, id(1)), "a refused flight burns nothing and goes nowhere");
    tx.rollback().await.unwrap();
}

#[tokio::test]
async fn a_blind_jump_comes_out_only_in_a_sector_with_no_thread_into_it() {
    let Some(pool) = database().await else { return };
    let mut tx = pool.begin().await.unwrap();
    sandbox(&mut tx).await;
    profile(&mut tx, 1, Some("explore"), Some(id(1))).await;
    // The home sector is heard: the home port and one of its neighbours. Every
    // other star of it now has a thread to it, so the only uncharted sector is
    // the far pair -- whichever of the two the draw lands on.
    open(&mut tx, 1, id(1), "named", "now() - interval '1 day'").await;
    open(&mut tx, 1, id(2), "played", "now() - interval '1 day'").await;

    for _ in 0..3 {
        let flown = fly(&mut tx, 1, Heading::Blind).await.unwrap().unwrap();
        assert_eq!(flown.kind, Kind::Blind);
        match flown.outcome {
            Outcome::Lost => assert_eq!((flown.to, flown.cost), (None, BLIND)),
            Outcome::Bonus => assert_eq!(flown.cost, 0),
            Outcome::Arrived => assert_eq!(flown.cost, BLIND),
        }
        if let Some(to) = flown.to {
            assert!(to == id(30) || to == id(31), "came out at {to}, which has a thread to what was heard");
        }
        // Back home by the log, so every jump sets off from the home sector.
        sqlx::query("DELETE FROM flight WHERE user_id = 1").execute(&mut *tx).await.unwrap();
    }

    // With the far sector heard too, there is nowhere left, and nothing burns.
    open(&mut tx, 1, id(30), "played", "now() - interval '1 day'").await;
    assert_eq!(fly(&mut tx, 1, Heading::Blind).await.unwrap(), Err(Refusal::NowhereToJump));
    assert_eq!(ship(&mut tx, 1).await.unwrap().unwrap().fuel, TANK);
    tx.rollback().await.unwrap();
}
