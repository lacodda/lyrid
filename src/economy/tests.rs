//! The economy: the catalogue's rules on their own, and buying against a real
//! database.
//!
//! The database half needs `LYRID_TEST_DATABASE_URL` and says so when it is
//! missing; every test that writes does it inside a transaction it rolls back.

use sqlx::postgres::PgPoolOptions;
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

use super::*;

fn economy(light: i64, research: i64, owned: &[Item]) -> Economy {
    Economy {
        light: Account { earned: light, spent: 0 },
        research: Account { earned: research, spent: 0 },
        owned: Owned::new(owned.iter().copied()),
    }
}

#[test]
fn the_engine_lengthens_the_reach_and_the_hold_carries_more_contracts() {
    assert_eq!(Owned::default().reach(), ROUTES);
    assert_eq!(Owned::new([Item::Engine1]).reach(), ROUTES + 4);
    assert_eq!(Owned::new([Item::Engine1, Item::Engine2]).reach(), ROUTES + 8);
    assert_eq!(Owned::default().contracts_per_day(), 1);
    assert_eq!(Owned::new([Item::Hold1]).contracts_per_day(), 2);
    assert_eq!(Owned::new([Item::Hold1, Item::Hold2]).contracts_per_day(), 3);
    assert_eq!(Owned::new([Item::Scanner, Item::Antenna]).reach(), ROUTES, "only the engine moves the reach");
}

#[test]
fn each_stage_of_the_bay_sends_one_more_probe() {
    assert_eq!(Owned::default().probes(), 0);
    assert_eq!(Owned::new([Item::Probe1]).probes(), 1);
    assert_eq!(Owned::new([Item::Probe1, Item::Probe2]).probes(), 2);
    assert_eq!(Owned::new([Item::Engine1, Item::Hold1]).probes(), 0, "only the bay sends them");
}

#[test]
fn the_schema_sells_exactly_what_the_catalogue_does() {
    let migration = include_str!("../../migrations/0023_far_instruments.sql");
    let list = migration
        .split("CHECK (item IN (")
        .nth(1)
        .and_then(|rest| rest.split("))").next())
        .expect("0023 lists the items");
    let mut sold: Vec<&str> = list.split(',').map(|item| item.trim().trim_matches('\'')).collect();
    let mut catalogue: Vec<&str> = Item::ALL.iter().map(|item| item.key()).collect();
    sold.sort_unstable();
    catalogue.sort_unstable();
    assert_eq!(sold, catalogue);
}

#[test]
fn an_item_is_bought_once_in_order_and_paid_for_in_its_own_currency() {
    assert_eq!(can_buy(&economy(300, 0, &[]), Item::Scanner), Ok(()));
    assert_eq!(can_buy(&economy(299, 0, &[]), Item::Scanner), Err(Refusal::Short(Currency::Light)));
    assert_eq!(can_buy(&economy(10_000, 0, &[Item::Scanner]), Item::Scanner), Err(Refusal::Owned));
    assert_eq!(can_buy(&economy(10_000, 0, &[]), Item::Engine2), Err(Refusal::NeedsEarlier));
    assert_eq!(can_buy(&economy(10_000, 0, &[Item::Engine1]), Item::Engine2), Ok(()));
    // Light does not buy a lens, however much of it there is.
    assert_eq!(can_buy(&economy(10_000, 19, &[]), Item::EraLens), Err(Refusal::Short(Currency::Research)));
    assert_eq!(can_buy(&economy(0, 20, &[]), Item::EraLens), Ok(()));
}

#[test]
fn every_item_costs_something_and_needs_only_an_item_of_its_own_kind() {
    for item in Item::ALL {
        assert!(item.price() > 0, "{item:?}");
        if let Some(earlier) = item.requires() {
            assert_eq!(earlier.currency(), item.currency(), "{item:?}");
            assert!(earlier.price() < item.price(), "{item:?} costs less than the stage before it");
            assert_eq!(earlier.requires(), None, "{item:?}: one stage before, not a chain");
        }
    }
}

async fn database() -> Option<PgPool> {
    let _ = dotenvy::dotenv();
    let Ok(url) = std::env::var("LYRID_TEST_DATABASE_URL") else {
        eprintln!("LYRID_TEST_DATABASE_URL is not set: buying was NOT checked against a database");
        return None;
    };
    let pool = PgPoolOptions::new().max_connections(2).connect(&url).await.expect("test database");
    sqlx::migrate!().run(&pool).await.expect("migrations apply");
    Some(pool)
}

/// An account in the exploration mode with its expedition begun at a star the
/// canon need not hold: a ship, and nothing gathered yet.
async fn explorer(tx: &mut PgConnection) -> i32 {
    let user: i32 = sqlx::query_scalar("INSERT INTO app_user (email, password_hash) VALUES ($1, 'x') RETURNING id")
        .bind(format!("{}@economy.test", Uuid::from_u128(rand::random())))
        .fetch_one(&mut *tx)
        .await
        .unwrap();
    sqlx::query("INSERT INTO user_profile (user_id, mode, home_port) VALUES ($1, 'explore', $2)")
        .bind(user)
        .bind(Uuid::from_u128(rand::random()))
        .execute(&mut *tx)
        .await
        .unwrap();
    user
}

/// A paid listen of `light`, an hour ago and an id of its own.
async fn gathered(tx: &mut PgConnection, user: i32, light: i32) {
    sqlx::query(
        "INSERT INTO listen (user_id, listened_at, recording, artist_mbids, seconds, light, minutes, source)
         VALUES ($1, now() - interval '1 hour' - random() * interval '1 day', $2, '{}', 180, $3, 3, 'listenbrainz')",
    )
    .bind(user)
    .bind(Uuid::from_u128(rand::random()))
    .bind(light)
    .execute(tx)
    .await
    .unwrap();
}

#[tokio::test]
async fn light_is_what_was_gathered_less_what_was_spent() {
    let Some(pool) = database().await else { return };
    let mut tx = pool.begin().await.unwrap();
    let user = explorer(&mut tx).await;
    gathered(&mut tx, user, 250).await;
    gathered(&mut tx, user, 100).await;

    let before = super::economy(&mut tx, user).await.unwrap().expect("an explorer with a ship has an economy");
    assert_eq!(before.light, Account { earned: 350, spent: 0 });

    let after = buy(&mut tx, user, Item::Scanner).await.unwrap().unwrap();
    assert_eq!(after.light, Account { earned: 350, spent: 300 });
    assert!(after.owned.has(Item::Scanner));

    // Bought once; and what is left does not buy the engine.
    assert_eq!(buy(&mut tx, user, Item::Scanner).await.unwrap(), Err(Refusal::Owned));
    assert_eq!(buy(&mut tx, user, Item::Engine1).await.unwrap(), Err(Refusal::Short(Currency::Light)));
    assert_eq!(buy(&mut tx, user, Item::Engine2).await.unwrap(), Err(Refusal::NeedsEarlier));

    // The purchase keeps the price it was bought at.
    let row: (String, i32) = sqlx::query_as("SELECT currency, price FROM purchase WHERE user_id = $1")
        .bind(user)
        .fetch_one(&mut *tx)
        .await
        .unwrap();
    assert_eq!(row, ("light".to_string(), Item::Scanner.price()));
    tx.rollback().await.unwrap();
}

#[tokio::test]
async fn a_look_through_the_telescope_is_spent_light_like_any_other() {
    let Some(pool) = database().await else { return };
    let mut tx = pool.begin().await.unwrap();
    let user = explorer(&mut tx).await;
    gathered(&mut tx, user, 350).await;
    sqlx::query("INSERT INTO telescope_look (user_id, star_mbid, price) VALUES ($1, $2, 100)")
        .bind(user)
        .bind(Uuid::from_u128(rand::random()))
        .execute(&mut *tx)
        .await
        .unwrap();
    let economy = super::economy(&mut tx, user).await.unwrap().unwrap();
    assert_eq!(economy.light, Account { earned: 350, spent: 100 });
    // And it is gone: what is left no longer buys the scanner.
    assert_eq!(buy(&mut tx, user, Item::Scanner).await.unwrap(), Err(Refusal::Short(Currency::Light)));
    tx.rollback().await.unwrap();
}

#[tokio::test]
async fn research_is_what_fulfilled_contracts_paid() {
    let Some(pool) = database().await else { return };
    let mut tx = pool.begin().await.unwrap();
    let user = explorer(&mut tx).await;
    // One fulfilled, one not: only the first has paid.
    sqlx::query("INSERT INTO contract (user_id, kind, star_mbid, goal, reward, done_at) VALUES ($1, 'home_sector', $2, 3, 25, now())")
        .bind(user)
        .bind(Uuid::from_u128(rand::random()))
        .execute(&mut *tx)
        .await
        .unwrap();
    sqlx::query("INSERT INTO contract (user_id, kind, star_mbid, goal, reward, day, slot) VALUES ($1, 'sector', $2, 3, 10, current_date, 0)")
        .bind(user)
        .bind(Uuid::from_u128(rand::random()))
        .execute(&mut *tx)
        .await
        .unwrap();

    let economy = super::economy(&mut tx, user).await.unwrap().unwrap();
    assert_eq!(economy.research, Account { earned: 25, spent: 0 });
    let bought = buy(&mut tx, user, Item::EraLens).await.unwrap().unwrap();
    assert_eq!(bought.research, Account { earned: 25, spent: 20 });
    assert_eq!(bought.light, Account::default(), "a lens costs no light");
    assert_eq!(buy(&mut tx, user, Item::TimeMachine).await.unwrap(), Err(Refusal::Short(Currency::Research)));
    tx.rollback().await.unwrap();
}

#[tokio::test]
async fn only_a_ship_has_an_economy_to_spend() {
    let Some(pool) = database().await else { return };
    let mut tx = pool.begin().await.unwrap();
    // The creative mode, and the exploration mode before its expedition: the
    // mode is chosen once, so each is an account of its own.
    for mode in ["create", "explore"] {
        let user = explorer(&mut tx).await;
        gathered(&mut tx, user, 1000).await;
        sqlx::query("DELETE FROM user_profile WHERE user_id = $1")
            .bind(user)
            .execute(&mut *tx)
            .await
            .unwrap();
        sqlx::query("INSERT INTO user_profile (user_id, mode) VALUES ($1, $2)")
            .bind(user)
            .bind(mode)
            .execute(&mut *tx)
            .await
            .unwrap();
        assert_eq!(super::economy(&mut tx, user).await.unwrap(), None, "{mode}");
        assert_eq!(buy(&mut tx, user, Item::Scanner).await.unwrap(), Err(Refusal::NoShip), "{mode}");
    }
    tx.rollback().await.unwrap();
}

#[tokio::test]
async fn the_log_refuses_an_item_twice_and_a_price_of_nothing() {
    let Some(pool) = database().await else { return };
    let mut tx = pool.begin().await.unwrap();
    let user = explorer(&mut tx).await;
    let insert = |item: &'static str, price: i32| {
        sqlx::query("INSERT INTO purchase (user_id, item, currency, price) VALUES ($1, $2, 'light', $3)")
            .bind(user)
            .bind(item)
            .bind(price)
    };
    {
        let mut savepoint = sqlx::Connection::begin(&mut *tx).await.unwrap();
        assert!(insert("scanner", 0).execute(&mut *savepoint).await.is_err(), "a price of nothing");
        savepoint.rollback().await.unwrap();
    }
    {
        let mut savepoint = sqlx::Connection::begin(&mut *tx).await.unwrap();
        assert!(
            insert("warp_drive", 10).execute(&mut *savepoint).await.is_err(),
            "an item the catalogue has not"
        );
        savepoint.rollback().await.unwrap();
    }
    insert("scanner", 300).execute(&mut *tx).await.unwrap();
    let mut savepoint = sqlx::Connection::begin(&mut *tx).await.unwrap();
    assert!(insert("scanner", 300).execute(&mut *savepoint).await.is_err(), "bought twice");
    savepoint.rollback().await.unwrap();
    tx.rollback().await.unwrap();
}
