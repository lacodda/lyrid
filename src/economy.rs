//! The economy of light: what a person in the exploration mode has gathered,
//! what it buys, and buying it.
//!
//! Two currencies, gathered two ways and spent on two kinds of thing:
//!
//! - **Light** is how much a person listens: every paid listen in the ledger
//!   (`scrobbling::light`). It buys the ship's **upgrades** -- an engine that
//!   lengthens its reach, a scanner that reads a star's sound, an antenna that
//!   picks up signals, a bay that sends probes, a hold that carries more
//!   contracts -- and every look through the telescope (`far`).
//! - **Research** is how well a person explores: what the contracts they
//!   fulfilled paid (bank 44). It buys the observer's **lenses** -- the colours
//!   of the eras and the time machine -- which the creative mode has open from
//!   the start.
//!
//! **Neither balance is stored.** It is what was gathered, read from the
//! ledger and the contracts, less what the logs of purchases and of looks say
//! was spent: a number kept beside them could only drift from them. An item is
//! bought once and kept, at the price of its day. See ADR 0035.

use std::collections::HashSet;

use serde::Serialize;
use sqlx::{Connection, PgConnection};

use crate::ship::ROUTES;

/// What there is to buy.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Item {
    /// Four more routes from every star the ship stands at.
    #[serde(rename = "engine_1")]
    Engine1,
    /// Four more again.
    #[serde(rename = "engine_2")]
    Engine2,
    /// Reads a star's sound on its card: energy, tempo, mood (bank 12).
    Scanner,
    /// Picks up the signal of the day and the radio from the dark in the
    /// exploration mode (bank 29, 18).
    Antenna,
    /// Sends a probe to read a sector while nobody is looking (bank 31).
    #[serde(rename = "probe_1")]
    Probe1,
    /// Keeps a second one out at the same time.
    #[serde(rename = "probe_2")]
    Probe2,
    /// Carries a second contract of the day.
    #[serde(rename = "hold_1")]
    Hold1,
    /// Carries a third.
    #[serde(rename = "hold_2")]
    Hold2,
    /// The colours of the eras over the sky (bank 44).
    EraLens,
    /// The sky as it was in a year (bank 13).
    TimeMachine,
}

/// What an item is bought with.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Currency {
    Light,
    Research,
}

impl Currency {
    fn as_str(self) -> &'static str {
        match self {
            Self::Light => "light",
            Self::Research => "research",
        }
    }
}

impl Item {
    /// Every item, in the order the catalogue lists them: the upgrades, then
    /// the lenses, the cheaper of each pair first.
    pub const ALL: [Self; 10] = [
        Self::Scanner,
        Self::Engine1,
        Self::Engine2,
        Self::Antenna,
        Self::Probe1,
        Self::Probe2,
        Self::Hold1,
        Self::Hold2,
        Self::EraLens,
        Self::TimeMachine,
    ];

    /// The item's name on the wire and in the log of purchases.
    pub const fn key(self) -> &'static str {
        match self {
            Self::Engine1 => "engine_1",
            Self::Engine2 => "engine_2",
            Self::Scanner => "scanner",
            Self::Antenna => "antenna",
            Self::Probe1 => "probe_1",
            Self::Probe2 => "probe_2",
            Self::Hold1 => "hold_1",
            Self::Hold2 => "hold_2",
            Self::EraLens => "era_lens",
            Self::TimeMachine => "time_machine",
        }
    }

    pub fn parse(key: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|item| item.key() == key)
    }

    /// The upgrades are bought with light, the lenses with research.
    pub const fn currency(self) -> Currency {
        match self {
            Self::EraLens | Self::TimeMachine => Currency::Research,
            _ => Currency::Light,
        }
    }

    /// What it costs.
    ///
    /// Measured against what a day gathers: someone who listens a couple of
    /// hours, some of it new, gathers two or three hundred light, and a
    /// contract of the day pays [`crate::expedition::board::REWARD`] research.
    /// The first upgrade is a day or two away, the whole ship a few weeks; the
    /// first lens is the expedition's first contract and one of the day.
    pub const fn price(self) -> i32 {
        match self {
            Self::Scanner => 300,
            Self::Hold1 => 400,
            Self::Probe1 => 500,
            Self::Engine1 | Self::Antenna => 600,
            Self::Probe2 => 1000,
            Self::Hold2 => 1200,
            Self::Engine2 => 1500,
            Self::EraLens => 20,
            Self::TimeMachine => 30,
        }
    }

    /// The item that has to be bought first, if any.
    pub const fn requires(self) -> Option<Self> {
        match self {
            Self::Engine2 => Some(Self::Engine1),
            Self::Hold2 => Some(Self::Hold1),
            Self::Probe2 => Some(Self::Probe1),
            _ => None,
        }
    }
}

/// What a person has bought.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Owned(HashSet<Item>);

impl Owned {
    pub fn new(items: impl IntoIterator<Item = Item>) -> Self {
        Self(items.into_iter().collect())
    }

    pub fn has(&self, item: Item) -> bool {
        self.0.contains(&item)
    }

    /// How many routes the ship has from a star: the drive's eight, and four
    /// more for each stage of the engine.
    pub fn reach(&self) -> i64 {
        ROUTES + 4 * i64::from(u8::from(self.has(Item::Engine1)) + u8::from(self.has(Item::Engine2)))
    }

    /// How many contracts a day's board holds: one, and one more for each
    /// stage of the hold.
    pub fn contracts_per_day(&self) -> i16 {
        1 + i16::from(u8::from(self.has(Item::Hold1)) + u8::from(self.has(Item::Hold2)))
    }

    /// How many probes can be out at once: none without a bay, and one for
    /// each stage of it.
    pub fn probes(&self) -> i64 {
        i64::from(u8::from(self.has(Item::Probe1)) + u8::from(self.has(Item::Probe2)))
    }
}

/// One currency's account.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
pub struct Account {
    pub earned: i64,
    pub spent: i64,
}

impl Account {
    pub const fn balance(self) -> i64 {
        self.earned - self.spent
    }
}

/// A person's economy as it stands.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Economy {
    pub light: Account,
    pub research: Account,
    pub owned: Owned,
}

impl Economy {
    fn account(&self, currency: Currency) -> Account {
        match currency {
            Currency::Light => self.light,
            Currency::Research => self.research,
        }
    }
}

/// Why an item was not bought.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refusal {
    /// Only a person with a ship -- the exploration mode, its expedition begun
    /// -- has an economy to spend.
    NoShip,
    /// Bought already: an item is bought once and kept.
    Owned,
    /// The item before it has to be bought first.
    NeedsEarlier,
    /// The balance of that currency is less than the price.
    Short(Currency),
}

/// Whether this economy can buy this item, and why not when it cannot.
pub fn can_buy(economy: &Economy, item: Item) -> Result<(), Refusal> {
    if economy.owned.has(item) {
        return Err(Refusal::Owned);
    }
    if item.requires().is_some_and(|earlier| !economy.owned.has(earlier)) {
        return Err(Refusal::NeedsEarlier);
    }
    if economy.account(item.currency()).balance() < i64::from(item.price()) {
        return Err(Refusal::Short(item.currency()));
    }
    Ok(())
}

/// What this person has bought. Empty for anyone who has bought nothing,
/// whatever their mode.
pub async fn owned(conn: &mut PgConnection, user: i32) -> sqlx::Result<Owned> {
    let keys: Vec<String> = sqlx::query_scalar("SELECT item FROM purchase WHERE user_id = $1")
        .bind(user)
        .fetch_all(conn)
        .await?;
    Ok(Owned::new(keys.iter().filter_map(|key| Item::parse(key))))
}

/// This person's economy, or `None` when they have none: a mode other than the
/// exploration, or an expedition not begun.
///
/// The contracts are settled first, so the research of one fulfilled since
/// anybody last looked is counted.
pub async fn economy(conn: &mut PgConnection, user: i32) -> sqlx::Result<Option<Economy>> {
    if !crate::ship::has_ship(conn, user).await? {
        return Ok(None);
    }
    crate::expedition::contracts(conn, user).await?;
    read(conn, user).await.map(Some)
}

/// The two accounts and what was bought, as the records stand. Nothing is
/// settled first, so research may lag a contract just fulfilled; light never
/// does.
pub(crate) async fn read(conn: &mut PgConnection, user: i32) -> sqlx::Result<Economy> {
    let (light, research, looks): (i64, i64, i64) = sqlx::query_as(
        "SELECT
             (SELECT COALESCE(sum(light), 0)::bigint FROM listen WHERE user_id = $1),
             (SELECT COALESCE(sum(reward), 0)::bigint FROM contract WHERE user_id = $1 AND done_at IS NOT NULL),
             (SELECT COALESCE(sum(price), 0)::bigint FROM telescope_look WHERE user_id = $1)",
    )
    .bind(user)
    .fetch_one(&mut *conn)
    .await?;
    let bought: Vec<(String, String, i32)> = sqlx::query_as("SELECT item, currency, price FROM purchase WHERE user_id = $1")
        .bind(user)
        .fetch_all(&mut *conn)
        .await?;
    let spent = |currency: Currency| -> i64 {
        bought
            .iter()
            .filter(|(_, paid_in, _)| paid_in == currency.as_str())
            .map(|(_, _, price)| i64::from(*price))
            .sum()
    };
    Ok(Economy {
        light: Account {
            earned: light,
            spent: spent(Currency::Light) + looks,
        },
        research: Account {
            earned: research,
            spent: spent(Currency::Research),
        },
        owned: Owned::new(bought.iter().filter_map(|(key, _, _)| Item::parse(key))),
    })
}

/// Buys an item, and answers with the economy after it.
///
/// One purchase at a time per person: the profile is held for the
/// transaction, as a flight holds it, so two tabs cannot both spend the same
/// light. What was gathered only grows meanwhile -- the ledger and the
/// fulfilled contracts are never taken back -- and needs no waiting for.
pub async fn buy(conn: &mut PgConnection, user: i32, item: Item) -> sqlx::Result<Result<Economy, Refusal>> {
    // Settled outside the purchase: it writes the moments contracts were
    // fulfilled, which is true whatever the purchase comes to.
    if !crate::ship::has_ship(conn, user).await? {
        return Ok(Err(Refusal::NoShip));
    }
    crate::expedition::contracts(conn, user).await?;

    let mut tx = conn.begin().await?;
    sqlx::query("SELECT 1 FROM user_profile WHERE user_id = $1 FOR UPDATE")
        .bind(user)
        .execute(&mut *tx)
        .await?;
    let before = read(&mut tx, user).await?;
    if let Err(refusal) = can_buy(&before, item) {
        return Ok(Err(refusal));
    }
    sqlx::query("INSERT INTO purchase (user_id, item, currency, price) VALUES ($1, $2, $3, $4)")
        .bind(user)
        .bind(item.key())
        .bind(item.currency().as_str())
        .bind(item.price())
        .execute(&mut *tx)
        .await?;
    let after = read(&mut tx, user).await?;
    tx.commit().await?;
    Ok(Ok(after))
}

#[cfg(test)]
mod tests;
