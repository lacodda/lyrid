//! The far instruments: a probe's clock on its own, and the rest against a
//! real database.
//!
//! The database half needs `LYRID_TEST_DATABASE_URL` and says so when it is
//! missing; every test that writes does it in a schema of its own, inside a
//! transaction it rolls back.

use sqlx::PgPool;
use sqlx::postgres::PgPoolOptions;

use super::*;

fn id(n: u128) -> Uuid {
    Uuid::from_u128(n)
}

fn at(seconds: i64) -> OffsetDateTime {
    OffsetDateTime::from_unix_timestamp(seconds).unwrap()
}

// --------------------------------------------------------- a probe's clock

#[test]
fn a_probe_reads_one_star_an_hour_and_is_back_with_the_last() {
    let sent = at(1_000_000);
    let probe = Probe {
        id: 1,
        place: None,
        reads: vec![id(1), id(2), id(3)],
        launched_at: sent,
    };
    let after = |minutes: i64| sent + Duration::minutes(minutes);
    for (minutes, read) in [(0, 0), (59, 0), (60, 1), (119, 1), (120, 2), (180, 3), (10_000, 3)] {
        assert_eq!(probe.read_by(after(minutes)), read, "{minutes} minutes out");
    }
    assert_eq!(probe.next_at(after(0)), Some(after(60)));
    assert_eq!(probe.next_at(after(119)), Some(after(120)));
    assert_eq!(probe.next_at(after(180)), None);
    assert_eq!(probe.back_at(), after(180));
    assert!(probe.is_out(after(179)));
    assert!(!probe.is_out(after(180)));
    // A clock that went back reads nothing rather than something negative.
    assert_eq!(probe.read_by(after(-90)), 0);
}

#[test]
fn two_fields_are_one_when_their_middles_are_closer_than_half_of_it() {
    assert!(same_field((0.0, 0.0), (FIELD / 2.0 - 1.0, 0.0)));
    assert!(!same_field((0.0, 0.0), (FIELD / 2.0 + 1.0, 0.0)));
}

// -------------------------------------------------------------- database

async fn run(tx: &mut PgConnection, sql: &str) {
    sqlx::query(sqlx::AssertSqlSafe(sql.to_string())).execute(tx).await.unwrap();
}

/// A schema of its own inside a transaction that is rolled back: the tables
/// the instruments read, empty, whatever the database under the tests holds.
///
/// The sky in it: a home star (1) with a thread to ten neighbours (2 to 11),
/// strongest first, and far from them a dark sector of three (30, 31, 32).
async fn sandbox(tx: &mut PgConnection) {
    let schema = format!("far_{:016x}", rand::random::<u64>());
    run(tx, &format!("CREATE SCHEMA {schema}")).await;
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
        "contract",
        "purchase",
        "telescope_look",
        "probe",
    ] {
        run(tx, &format!("CREATE TABLE {schema}.{table} (LIKE public.{table} INCLUDING ALL)")).await;
    }
    run(tx, &format!("SET LOCAL search_path TO {schema}")).await;
    run(tx, "INSERT INTO similarity_metric (id, key, description) VALUES (1, 'm', 'd')").await;
    run(
        tx,
        "INSERT INTO sky_layout (id, key, frame, metric_id, description, seed) VALUES (1, 'first', 'first', 1, 'test', 1)",
    )
    .await;
    for n in 1..=11_u8 {
        star(tx, n.into(), f32::from(n), 0.0).await;
    }
    for n in 2..=11_u8 {
        edge(tx, 1, n.into(), 1.0 - f32::from(n) / 100.0).await;
    }
    star(tx, 30, 600.0, 600.0).await;
    star(tx, 31, 610.0, 600.0).await;
    star(tx, 32, 600.0, 620.0).await;
    edge(tx, 30, 31, 0.5).await;
    edge(tx, 30, 32, 0.4).await;
}

async fn star(tx: &mut PgConnection, artist: i32, x: f32, y: f32) {
    sqlx::query("INSERT INTO artist (id, mbid, name, sort_name) VALUES ($1, $2, $3, $3)")
        .bind(artist)
        .bind(id(u128::try_from(artist).unwrap()))
        .bind(format!("Star {artist}"))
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

/// An explorer whose expedition began at the home star, with this much light
/// and these items.
async fn explorer(tx: &mut PgConnection, user: i32, light: i32, items: &[Item]) {
    sqlx::query("INSERT INTO user_profile (user_id, mode, home_port) VALUES ($1, 'explore', $2)")
        .bind(user)
        .bind(id(1))
        .execute(&mut *tx)
        .await
        .unwrap();
    if light > 0 {
        sqlx::query(
            "INSERT INTO listen (user_id, listened_at, recording, artist_mbids, seconds, light, minutes, source)
             VALUES ($1, now() - interval '2 days', gen_random_uuid(), '{}', 180, $2, 3, 'listenbrainz')",
        )
        .bind(user)
        .bind(light)
        .execute(&mut *tx)
        .await
        .unwrap();
    }
    for item in items {
        sqlx::query("INSERT INTO purchase (user_id, item, currency, price) VALUES ($1, $2, 'light', 1)")
            .bind(user)
            .bind(item.key())
            .execute(&mut *tx)
            .await
            .unwrap();
    }
}

async fn heard(tx: &mut PgConnection, user: i32, star: u128) {
    sqlx::query("INSERT INTO star_opening (user_id, artist_mbid, opened_at, how) VALUES ($1, $2, now(), 'played')")
        .bind(user)
        .bind(id(star))
        .execute(tx)
        .await
        .unwrap();
}

/// A pool on the test database, or `None` with a note when there is none.
async fn database() -> Option<PgPool> {
    let _ = dotenvy::dotenv();
    let Ok(url) = std::env::var("LYRID_TEST_DATABASE_URL") else {
        eprintln!("LYRID_TEST_DATABASE_URL is not set; skipping the database half of the far instruments");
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
async fn nobody_without_a_ship_has_the_instruments() {
    let Some(pool) = database().await else { return };
    let mut tx = pool.begin().await.unwrap();
    let shapes = Shapes::default();
    sandbox(&mut tx).await;
    run(
        &mut tx,
        "INSERT INTO user_profile (user_id, mode) VALUES (1, 'explore'), (2, 'create'), (3, NULL)",
    )
    .await;
    for user in 1..=3 {
        assert_eq!(looks(&mut tx, &shapes, user).await.unwrap(), None, "user {user}");
        assert_eq!(look(&mut tx, &shapes, user, 600.0, 600.0).await.unwrap(), Err(Refusal::NoShip), "user {user}");
        assert_eq!(probes(&mut tx, user, at(0)).await.unwrap(), None, "user {user}");
        assert_eq!(launch(&mut tx, user, 600.0, 600.0, at(0)).await.unwrap(), Err(Refusal::NoShip), "user {user}");
        assert_eq!(tune_in(&mut tx, user, None).await.unwrap(), Err(Refusal::NoShip), "user {user}");
    }
    tx.rollback().await.unwrap();
}

#[tokio::test]
async fn a_look_shows_the_shape_around_the_nearest_star_and_costs_light() {
    let Some(pool) = database().await else { return };
    let mut tx = pool.begin().await.unwrap();
    let shapes = Shapes::default();
    sandbox(&mut tx).await;
    explorer(&mut tx, 1, 250, &[]).await;

    let seen = look(&mut tx, &shapes, 1, 590.0, 590.0).await.unwrap().unwrap();
    assert_eq!((seen.x, seen.y), (600.0, 600.0), "anchored at the star nearest to the aim");
    // Both threads of the sector, the stronger first, and nothing of the home
    // one, which is a field away.
    assert_eq!(seen.threads, [[600.0, 600.0, 610.0, 600.0], [600.0, 600.0, 600.0, 620.0]]);
    assert_eq!(looks(&mut tx, &shapes, 1).await.unwrap().unwrap(), [seen]);
    let light = crate::economy::read(&mut tx, 1).await.unwrap().light;
    assert_eq!((light.earned, light.spent), (250, i64::from(LOOK_PRICE)));

    // It opened nothing: only listening does.
    let opened: i64 = sqlx::query_scalar("SELECT count(*) FROM star_opening").fetch_one(&mut *tx).await.unwrap();
    assert_eq!(opened, 0);
    tx.rollback().await.unwrap();
}

#[tokio::test]
async fn a_look_that_would_show_nothing_new_is_refused_before_it_is_paid() {
    let Some(pool) = database().await else { return };
    let mut tx = pool.begin().await.unwrap();
    let shapes = Shapes::default();
    sandbox(&mut tx).await;
    explorer(&mut tx, 1, 150, &[]).await;

    assert_eq!(look(&mut tx, &shapes, 1, -900.0, -900.0).await.unwrap(), Err(Refusal::NothingThere));
    look(&mut tx, &shapes, 1, 600.0, 600.0).await.unwrap().unwrap();
    // A neighbour of the same field, and then a field not seen yet that fifty
    // light do not buy.
    assert_eq!(look(&mut tx, &shapes, 1, 600.0, 620.0).await.unwrap(), Err(Refusal::SeenAlready));
    assert_eq!(look(&mut tx, &shapes, 1, 1.0, 0.0).await.unwrap(), Err(Refusal::LightShort));
    let paid: i64 = sqlx::query_scalar("SELECT count(*) FROM telescope_look").fetch_one(&mut *tx).await.unwrap();
    assert_eq!(paid, 1);
    tx.rollback().await.unwrap();
}

#[tokio::test]
async fn a_look_follows_its_star_to_a_new_sky() {
    let Some(pool) = database().await else { return };
    let mut tx = pool.begin().await.unwrap();
    let shapes = Shapes::default();
    sandbox(&mut tx).await;
    explorer(&mut tx, 1, 250, &[]).await;
    look(&mut tx, &shapes, 1, 600.0, 600.0).await.unwrap().unwrap();

    // A newer layout that has the star somewhere else, and one without it.
    run(
        &mut tx,
        "INSERT INTO sky_layout (id, key, frame, metric_id, description, seed, created_at) VALUES (2, 'second', 'second', 1, 'test', 1, now() + interval '1 hour')",
    )
    .await;
    assert_eq!(looks(&mut tx, &shapes, 1).await.unwrap().unwrap(), []);
    run(
        &mut tx,
        "INSERT INTO artist_position (layout_id, artist_id, x, y) VALUES (2, 30, -50, 70), (2, 31, -40, 70)",
    )
    .await;
    let seen = looks(&mut tx, &shapes, 1).await.unwrap().unwrap();
    assert_eq!((seen[0].x, seen[0].y), (-50.0, 70.0));
    assert_eq!(seen[0].threads, [[-50.0, 70.0, -40.0, 70.0]]);
    tx.rollback().await.unwrap();
}

#[tokio::test]
async fn a_probe_names_the_stars_it_has_read_and_no_others() {
    let Some(pool) = database().await else { return };
    let mut tx = pool.begin().await.unwrap();
    sandbox(&mut tx).await;
    explorer(&mut tx, 1, 0, &[Item::Probe1]).await;
    let sent = at(1_000_000);

    launch(&mut tx, 1, 605.0, 595.0, sent).await.unwrap().unwrap();
    let out = probes(&mut tx, 1, sent + Duration::minutes(30)).await.unwrap().unwrap();
    assert_eq!((out.bays, out.log.len()), (1, 1));
    assert_eq!(out.log[0].place, Some((600.0, 600.0)));
    assert_eq!(out.readings, [], "nothing read in the first half hour");

    // The star it was aimed at first, then its neighbours from the strongest.
    let names = |probes: &Probes| probes.readings.iter().map(|star| star.name.clone()).collect::<Vec<_>>();
    let halfway = probes(&mut tx, 1, sent + Duration::hours(2)).await.unwrap().unwrap();
    assert_eq!(names(&halfway), ["Star 30", "Star 31"]);
    assert_eq!(halfway.readings[1].read_at, sent + Duration::hours(2));
    let back = probes(&mut tx, 1, sent + Duration::days(30)).await.unwrap().unwrap();
    assert_eq!(names(&back), ["Star 30", "Star 31", "Star 32"]);

    let opened: i64 = sqlx::query_scalar("SELECT count(*) FROM star_opening").fetch_one(&mut *tx).await.unwrap();
    assert_eq!(opened, 0, "a probe opens nothing: only listening does");
    tx.rollback().await.unwrap();
}

#[tokio::test]
async fn a_probe_reads_what_is_neither_heard_nor_read_and_at_most_eight() {
    let Some(pool) = database().await else { return };
    let mut tx = pool.begin().await.unwrap();
    sandbox(&mut tx).await;
    explorer(&mut tx, 1, 0, &[Item::Probe1]).await;
    heard(&mut tx, 1, 1).await;
    heard(&mut tx, 1, 3).await;

    let first = at(1_000_000);
    launch(&mut tx, 1, 1.0, 0.0, first).await.unwrap().unwrap();
    let log = probes(&mut tx, 1, first).await.unwrap().unwrap().log;
    // Star 1 is heard, so the probe starts at its strongest neighbour; 3 is
    // left out, and eight is as many as it takes.
    assert_eq!(log[0].reads, [2, 4, 5, 6, 7, 8, 9, 10].map(id));

    // The second one to the same sector reads on from there, and then there
    // is nothing left.
    let second = first + Duration::hours(8);
    launch(&mut tx, 1, 1.0, 0.0, second).await.unwrap().unwrap();
    let log = probes(&mut tx, 1, second).await.unwrap().unwrap().log;
    assert_eq!(log[1].reads, [id(11)]);
    let third = second + Duration::hours(1);
    assert_eq!(launch(&mut tx, 1, 1.0, 0.0, third).await.unwrap(), Err(Refusal::NothingToRead));
    tx.rollback().await.unwrap();
}

#[tokio::test]
async fn the_bay_sends_as_many_probes_as_it_holds() {
    let Some(pool) = database().await else { return };
    let mut tx = pool.begin().await.unwrap();
    sandbox(&mut tx).await;
    explorer(&mut tx, 1, 0, &[]).await;
    explorer(&mut tx, 2, 0, &[Item::Probe1]).await;
    explorer(&mut tx, 3, 0, &[Item::Probe1, Item::Probe2]).await;
    let now = at(1_000_000);
    assert_eq!(launch(&mut tx, 1, 600.0, 600.0, now).await.unwrap(), Err(Refusal::NoProbe));

    launch(&mut tx, 2, 600.0, 600.0, now).await.unwrap().unwrap();
    // Three stars, three hours: out a minute before, and back on the hour.
    let late = now + Duration::minutes(179);
    assert_eq!(launch(&mut tx, 2, 1.0, 0.0, late).await.unwrap(), Err(Refusal::ProbesOut));
    launch(&mut tx, 2, 1.0, 0.0, now + Duration::hours(3)).await.unwrap().unwrap();

    launch(&mut tx, 3, 600.0, 600.0, now).await.unwrap().unwrap();
    launch(&mut tx, 3, 1.0, 0.0, now).await.unwrap().unwrap();
    assert_eq!(launch(&mut tx, 3, 5.0, 0.0, now).await.unwrap(), Err(Refusal::ProbesOut));
    assert_eq!(
        launch(&mut tx, 3, -900.0, 0.0, now + Duration::days(1)).await.unwrap(),
        Err(Refusal::NothingThere)
    );
    tx.rollback().await.unwrap();
}

fn station(star: i32) -> Station {
    Station {
        id: star,
        mbid: id(u128::try_from(star).unwrap()),
        name: format!("Star {star}"),
        x: 0.0,
        y: 0.0,
        channels: vec!["UU".to_string()],
    }
}

#[tokio::test]
async fn the_radio_from_the_dark_prefers_a_sector_nobody_has_been_near() {
    let Some(pool) = database().await else { return };
    let mut tx = pool.begin().await.unwrap();
    sandbox(&mut tx).await;
    explorer(&mut tx, 1, 0, &[]).await;
    explorer(&mut tx, 2, 0, &[Item::Antenna]).await;
    // Two playable stars beside the one heard, one heard itself, and one in
    // the dark.
    let tuning = Tuning::of([1, 2, 3, 30].map(station).to_vec());
    for user in [1, 2] {
        heard(&mut tx, user, 1).await;
    }
    assert_eq!(tune_in(&mut tx, 1, Some(&tuning)).await.unwrap(), Err(Refusal::NoAntenna));

    // Whatever the shuffle: the dark one first, then the two merely unheard,
    // and the one heard never.
    for _ in 0..8 {
        let mut ids: Vec<i32> = tune_in(&mut tx, 2, Some(&tuning)).await.unwrap().unwrap().iter().map(|star| star.id).collect();
        assert_eq!(ids.remove(0), 30);
        ids.sort_unstable();
        assert_eq!(ids, [2, 3]);
    }

    // Heard everything that can play: silence, not a repeat. And no sky at
    // all is silence too.
    let played_out = Tuning::of(vec![station(1)]);
    assert_eq!(tune_in(&mut tx, 2, Some(&played_out)).await.unwrap(), Ok(Vec::new()));
    assert_eq!(tune_in(&mut tx, 2, None).await.unwrap(), Ok(Vec::new()));
    tx.rollback().await.unwrap();
}
