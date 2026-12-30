//! Listening to the sky: the radio of a nebula or of a station, and the signal
//! of the day.
//!
//! All of them play the artists' own `YouTube` channels, through the uploads playlist
//! ADR 0011 settled on -- the canon links an artist to a channel, not a
//! recording to a service, so what plays is a star, not a track.
//!
//! **Only a small part of the sky can play.** A star is playable when it is
//! placed and the canon holds its channel in the embeddable `/channel/UC…`
//! form: about ten thousand of them, on the 100,000-star slice and on the full
//! canon alike, because the channels are the scarce part. So instead of asking
//! Postgres which of a nebula's thousands of members have one -- measured at
//! 0.4 s warm and 3 s cold for Electronic on the slice -- the playable stars
//! are read once per layout into a [`Tuning`], and a radio or a signal is a
//! filter over it.

use std::collections::HashSet;
use std::sync::Arc;

use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::{Json, Router, routing::get, routing::post};
use serde::{Deserialize, Serialize};
use sqlx::{PgConnection, PgExecutor, PgPool};
use time::{Date, OffsetDateTime};
use tokio::sync::Mutex;

use crate::api::artists::channels_of;
use crate::api::dossiers::plain_name;
use crate::api::refusal::Refusal;
use crate::api::scrobbling::signed_in;
use crate::app::AppState;
use crate::layout::tiles::brightness;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/radio", get(radio))
        .route("/api/labels/{id}/radio", get(label_radio))
        .route("/api/scenes/{qid}/radio", get(scene_radio))
        .route("/api/signal", get(signal))
        .route("/api/me/silent-channels", post(report_silent))
}

/// A star that can be played: where it is, and what to play.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Station {
    pub id: i32,
    /// What a person's progress names the star by: the id above is renumbered by
    /// every rebuild of the canon.
    pub mbid: uuid::Uuid,
    pub name: String,
    pub x: f32,
    pub y: f32,
    /// The uploads playlists of the artist's channels, never empty: the ones
    /// found silent are left out, and a star with no other is no station.
    pub channels: Vec<String>,
}

/// A playable star, with what a radio and a signal need to choose it.
#[derive(Clone, Debug)]
struct Tuned {
    station: Station,
    /// As the sky draws it: the square root of listeners over the brightest.
    brightness: f32,
    /// Outside the stars the wide sky draws -- see [`dark_after`].
    dark: bool,
    /// The artist's main genre and main style, from `main_genres`.
    genre: Option<String>,
    style: Option<String>,
}

/// Every playable star of one layout.
pub struct Tuning {
    layout: LayoutKey,
    /// The day it was read. A channel found silent comes back after a month,
    /// and it is the next day's reading that brings it.
    day: Date,
    /// The listeners of the layout's brightest star, which every other star
    /// is dimmed against.
    brightest: f32,
    stars: Vec<Tuned>,
}

impl Tuning {
    /// Up to `n` playable stars at random, each at most once.
    pub(crate) fn draw(&self, n: usize) -> Vec<Station> {
        rand::seq::index::sample(&mut rand::rng(), self.stars.len(), n.min(self.stars.len()))
            .into_iter()
            .map(|at| self.stars[at].station.clone())
            .collect()
    }

    /// A tuning of exactly these stars, for the tests of what draws from one.
    #[cfg(test)]
    pub(crate) fn of(stations: Vec<Station>) -> Self {
        Self {
            layout: LayoutKey { id: 1, created: 0 },
            day: today(),
            brightest: 1.0,
            stars: stations
                .into_iter()
                .map(|station| Tuned {
                    station,
                    brightness: 0.0,
                    dark: true,
                    genre: None,
                    style: None,
                })
                .collect(),
        }
    }

    /// The same sky without these channels: a star left with none is no
    /// station any more.
    fn without(&self, silent: &HashSet<String>) -> Self {
        let mut stars = self.stars.clone();
        for star in &mut stars {
            star.station.channels.retain(|channel| !silent.contains(channel));
        }
        stars.retain(|star| !star.station.channels.is_empty());
        Self {
            layout: self.layout,
            day: self.day,
            brightest: self.brightest,
            stars,
        }
    }
}

/// The server's day, which is only what a tuning's age is counted in.
fn today() -> Date {
    OffsetDateTime::now_utc().date()
}

/// The current layout, as anything placing stars on it needs to know it.
#[derive(Clone, Copy, Debug)]
pub struct Sky {
    pub layout: i16,
    pub brightest: f32,
}

/// Which layout something held in memory was read from. The created-at time rides along with
/// the id because a stand reseeded from a dump can bring the same id back
/// with different stars behind it.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(crate) struct LayoutKey {
    id: i16,
    created: i64,
}

/// The tuning, held between requests and rebuilt when the layout changes, and
/// once a day.
///
/// A mutex rather than a read-write lock: the only slow path is a rebuild, and
/// two requests that both find the tuning stale should not both read ten
/// thousand rows -- the second waits and takes the first one's work.
#[derive(Clone, Default)]
pub struct Dial(Arc<Mutex<Option<Arc<Tuning>>>>);

impl Dial {
    /// Reads the tuning ahead of the first request that needs it. A failure
    /// is only logged: the first radio will try again and say so itself.
    pub async fn warm(self, pool: PgPool) {
        match self.tuning(&pool).await {
            Ok(Some(tuning)) => tracing::info!(stations = tuning.stars.len(), "playable stars read"),
            Ok(None) => tracing::info!("no layout yet, so nothing on the sky can play"),
            Err(error) => tracing::warn!(%error, "the playable stars could not be read ahead of time"),
        }
    }

    /// The current layout and its brightest star, read with the tuning rather
    /// than asked of Postgres again: finding the brightest of a hundred
    /// thousand placed stars is 150 ms, and every dossier needs it.
    pub async fn sky(&self, pool: &PgPool) -> sqlx::Result<Option<Sky>> {
        Ok(self.tuning(pool).await?.map(|tuning| Sky {
            layout: tuning.layout.id,
            brightest: tuning.brightest,
        }))
    }

    /// Every playable star of the current layout, or `None` with no layout.
    pub(crate) async fn tuning(&self, pool: &PgPool) -> sqlx::Result<Option<Arc<Tuning>>> {
        let mut connection = pool.acquire().await?;
        let Some(layout) = latest_layout(&mut connection).await? else {
            return Ok(None);
        };
        let mut held = self.0.lock().await;
        if let Some(tuning) = held.as_ref().filter(|tuning| tuning.layout == layout && tuning.day == today()) {
            return Ok(Some(Arc::clone(tuning)));
        }
        let tuning = Arc::new(tune(&mut connection, layout, dark_after()).await?);
        *held = Some(Arc::clone(&tuning));
        Ok(Some(tuning))
    }

    /// Takes channels off the air at once, in what is held: reading ten
    /// thousand rows again to leave one out would be a poor trade.
    async fn mute(&self, silent: &HashSet<String>) {
        let mut held = self.0.lock().await;
        if let Some(tuning) = held.as_mut() {
            *tuning = Arc::new(tuning.without(silent));
        }
    }
}

/// How many of the brightest stars the wide sky draws: the stars of pyramid
/// levels 0 and 1. A signal comes from beyond them, out of the dark -- a star
/// that only shows once the view has closed in.
///
/// Taken from the tile plan rather than written again here, so the dark is
/// the dark the map actually draws.
fn dark_after() -> usize {
    crate::layout::tiles::Plan::default().stars_at(1)
}

pub(crate) async fn latest_layout(connection: &mut PgConnection) -> sqlx::Result<Option<LayoutKey>> {
    let row = sqlx::query_as::<_, (i16, i64)>(
        "SELECT id, (extract(epoch FROM created_at) * 1000000)::bigint
         FROM sky_layout ORDER BY created_at DESC LIMIT 1",
    )
    .fetch_optional(connection)
    .await?;
    Ok(row.map(|(id, created)| LayoutKey { id, created }))
}

/// Reads the playable stars of a layout.
///
/// `drawn` is how many of the brightest stars count as lit; everything after
/// them in the tile order -- brightness down, then id up, the order the tiles
/// are cut in -- is dark.
async fn tune(connection: &mut PgConnection, layout: LayoutKey, drawn: usize) -> sqlx::Result<Tuning> {
    // The brightest star of all, to normalise against the way the tiles do.
    let brightest: f32 = sqlx::query_scalar(
        "SELECT COALESCE(max(al.listeners), 0)::real
         FROM artist_position p
         JOIN artist_listeners al ON al.artist_id = p.artist_id
         WHERE p.layout_id = $1",
    )
    .bind(layout.id)
    .fetch_one(&mut *connection)
    .await?;

    // The last lit star in the tile order. Everything after it is dark; with
    // no such star the whole sky fits in the wide levels and nothing is.
    let offset = i64::try_from(drawn.saturating_sub(1)).unwrap_or(i64::MAX);
    let edge: Option<(f32, i32)> = sqlx::query_as(
        "SELECT COALESCE(al.listeners, 0)::real, p.artist_id
         FROM artist_position p
         LEFT JOIN artist_listeners al ON al.artist_id = p.artist_id
         WHERE p.layout_id = $1
         ORDER BY 1 DESC, 2
         OFFSET $2 LIMIT 1",
    )
    .bind(layout.id)
    .bind(offset)
    .fetch_optional(&mut *connection)
    .await?;

    // Every placed star with a channel link, and its main genre and style.
    // Driven from the channel links, which are the few, rather than from the
    // stars, which are the many -- and "main" is asked of those few only.
    // MusicBrainz's special purpose artists are not acts, and are no station
    // of any radio or the signal, whatever channel someone linked to them.
    let rows = sqlx::query_as::<_, (i32, uuid::Uuid, String, f32, f32, f32, String, Option<String>, Option<String>)>(
        "WITH channel AS (
             SELECT u.artist_id, u.url FROM artist_url u
             JOIN artist a ON a.id = u.artist_id
             WHERE u.kind = 'youtube' AND u.url LIKE '%/channel/UC%'
               AND a.mbid <> ALL($2::uuid[])
         ),
         main AS (
             SELECT m.artist_id, m.is_style, g.name
             FROM main_genres(ARRAY(SELECT DISTINCT artist_id FROM channel)) m
             JOIN genre g ON g.id = m.genre_id
         )
         SELECT a.id, a.mbid, a.name, p.x, p.y, COALESCE(al.listeners, 0)::real, c.url, genre.name, style.name
         FROM channel c
         JOIN artist_position p ON p.artist_id = c.artist_id AND p.layout_id = $1
         JOIN artist a ON a.id = c.artist_id
         LEFT JOIN artist_listeners al ON al.artist_id = c.artist_id
         LEFT JOIN main genre ON genre.artist_id = c.artist_id AND NOT genre.is_style
         LEFT JOIN main style ON style.artist_id = c.artist_id AND style.is_style
         ORDER BY a.id, c.url",
    )
    .bind(layout.id)
    .bind(crate::import::special::special_purpose())
    .fetch_all(&mut *connection)
    .await?;

    // A report that has run out says nothing any more, and the charter says it
    // is kept for a month. Here because this runs once a day and at the start.
    sqlx::query("DELETE FROM channel_silence WHERE reported_on <= current_date - 30")
        .execute(&mut *connection)
        .await?;
    let silent: HashSet<String> = sqlx::query_scalar("SELECT channel FROM silent_channel")
        .fetch_all(&mut *connection)
        .await?
        .into_iter()
        .collect();

    // One station per artist, on the channels its card plays: the rows come in
    // artist order, so each artist's links arrive together.
    let stars = rows
        .chunk_by(|a, b| a.0 == b.0)
        .filter_map(|links| {
            let (id, mbid, name, x, y, listeners, _, genre, style) = links[0].clone();
            let channels = channels_of(links.iter().map(|link| link.6.as_str()), &silent);
            if channels.is_empty() {
                return None;
            }
            // After the edge in the tile order: dimmer, or as bright and
            // later by id.
            let dark = edge.is_some_and(|(edge_listeners, edge_id)| edge_listeners.total_cmp(&listeners).then(id.cmp(&edge_id)).is_gt());
            Some(Tuned {
                station: Station {
                    id,
                    mbid,
                    name,
                    x,
                    y,
                    channels,
                },
                brightness: brightness(listeners, brightest),
                dark,
                genre,
                style,
            })
        })
        .collect();
    Ok(Tuning {
        layout,
        day: today(),
        brightest,
        stars,
    })
}

/// A nebula a radio can play: a genre or a style, by the name the sky writes.
#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
pub struct Nebula {
    pub name: String,
    pub kind: Kind,
}

/// A radio needs at least this many stations to be offered. Below it, a
/// style's radio would repeat two or three channels in a loop; its genre is
/// offered instead, which is the wider sound the style sits inside.
const RADIO_MIN: usize = 8;

/// Which radio to offer for a star or a patch of sky whose main style and
/// genre are these: the style, which is the nearer name, when its radio has
/// enough to play -- otherwise the genre, when it has anything at all.
fn playable(stars: &[Tuned], genre: Option<&str>, style: Option<&str>) -> Option<Nebula> {
    let size = |kind: Kind, name: &str| nebula(stars, name, kind).count();
    let offer = |kind: Kind, name: &str| Nebula { name: name.to_string(), kind };
    if let Some(style) = style.filter(|style| size(Kind::Style, style) >= RADIO_MIN) {
        return Some(offer(Kind::Style, style));
    }
    genre.filter(|genre| size(Kind::Genre, genre) > 0).map(|genre| offer(Kind::Genre, genre))
}

/// The radio a card offers: its star's main style or genre, by [`playable`].
///
/// Never fails the card. The card is about the star, and a radio that could
/// not be worked out is a missing button, not a missing star -- so a failure
/// is logged and answered with none.
pub(crate) async fn radio_of(pool: &PgPool, dial: &Dial, id: i32) -> Option<Nebula> {
    let mains = sqlx::query_as::<_, (String, bool)>("SELECT g.name, m.is_style FROM main_genres(ARRAY[$1]) m JOIN genre g ON g.id = m.genre_id")
        .bind(id)
        .fetch_all(pool)
        .await;
    let tuning = dial.tuning(pool).await;
    match (mains, tuning) {
        (Ok(mains), Ok(Some(tuning))) => {
            let main = |style: bool| mains.iter().find(|row| row.1 == style).map(|row| row.0.as_str());
            playable(&tuning.stars, main(false), main(true))
        }
        (Ok(_), Ok(None)) => None,
        (Err(error), _) | (_, Err(error)) => {
            tracing::warn!(%error, artist = id, "the radio of a star could not be worked out");
            None
        }
    }
}

/// The radio for a patch of sky whose commonest main genre and style are
/// these, by [`playable`]. Like [`radio_of`], a failure is a missing offer.
pub(crate) async fn radio_here(pool: &PgPool, dial: &Dial, genre: Option<&str>, style: Option<&str>) -> Option<Nebula> {
    match dial.tuning(pool).await {
        Ok(tuning) => tuning.and_then(|tuning| playable(&tuning.stars, genre, style)),
        Err(error) => {
            tracing::warn!(%error, "the radio of a region could not be worked out");
            None
        }
    }
}

/// Whether a nebula is a genre or a style: the two layers of names on the sky.
#[derive(Deserialize, Serialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Genre,
    Style,
}

#[derive(Deserialize)]
struct RadioQuery {
    /// The nebula, by the name the sky writes on it.
    name: String,
    kind: Kind,
    /// Makes the queue repeatable: the same seed, the same order. The client
    /// draws a new one for each radio it starts.
    seed: u64,
}

/// The seed of a queue, where the address already says whose radio it is.
#[derive(Deserialize)]
struct SeedQuery {
    seed: u64,
}

/// What a radio is the radio of: a name written on the sky, or a roster that
/// has a dossier.
#[derive(Serialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
enum Source {
    Genre,
    Style,
    Label,
    Scene,
}

impl From<Kind> for Source {
    fn from(kind: Kind) -> Self {
        match kind {
            Kind::Genre => Self::Genre,
            Kind::Style => Self::Style,
        }
    }
}

/// One shape for every radio, whatever it is the radio of: the player that
/// takes the queue is one player.
#[derive(Serialize)]
struct Radio {
    name: String,
    kind: Source,
    /// In the order to play them. Empty when nobody here has a channel.
    stations: Vec<Station>,
}

/// How long one queue is. Fifty stations is a few hours of one video each;
/// a listener who gets to the end is sent a fresh queue on a new seed.
pub const RADIO_LENGTH: usize = 50;

/// The radio of a nebula: its stars with a channel, in a shuffled order that
/// favours the bright ones.
async fn radio(State(state): State<AppState>, Query(query): Query<RadioQuery>) -> Response {
    let known = sqlx::query_scalar::<_, i32>("SELECT id FROM genre WHERE name = $1 AND is_style = $2")
        .bind(&query.name)
        .bind(query.kind == Kind::Style)
        .fetch_optional(&state.pool)
        .await;
    match known {
        Ok(Some(_)) => {}
        // A name the canon does not have is a wrong address, not a quiet
        // nebula: an empty queue would read as "nobody here has a channel".
        Ok(None) => return Refusal::NoSuchGenre.into_response(),
        Err(error) => return unreadable(&error),
    }

    match state.dial.tuning(&state.pool).await {
        Ok(tuning) => {
            let stations = tuning
                .map(|tuning| queue(nebula(&tuning.stars, &query.name, query.kind), query.seed))
                .unwrap_or_default();
            (
                StatusCode::OK,
                Json(Radio {
                    name: query.name,
                    kind: query.kind.into(),
                    stations,
                }),
            )
                .into_response()
        }
        Err(error) => unreadable(&error),
    }
}

/// A station whose people can be played: a label, or a scene. The two that
/// have a dossier, and the rosters are the dossiers' own.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(crate) enum Roster {
    Label(i32),
    Scene(i32),
}

impl Roster {
    /// The name the station's dossier is headed with, or `None` when the
    /// canon has no such station.
    async fn name(self, db: impl PgExecutor<'_>) -> sqlx::Result<Option<String>> {
        match self {
            Self::Label(id) => {
                let name = sqlx::query_scalar::<_, String>("SELECT name FROM label WHERE id = $1")
                    .bind(id)
                    .fetch_optional(db)
                    .await?;
                Ok(name.map(|name| plain_name(&name).to_string()))
            }
            Self::Scene(qid) => {
                let name = sqlx::query_scalar::<_, Option<String>>("SELECT label FROM wikidata_item WHERE qid = $1")
                    .bind(qid)
                    .fetch_optional(db)
                    .await?;
                Ok(name.flatten())
            }
        }
    }

    /// Everyone on the station, on the sky or not. The tuning holds placed
    /// stars only, so meeting the two is what leaves the sky's.
    async fn members(self, db: impl PgExecutor<'_>) -> sqlx::Result<HashSet<i32>> {
        let (sql, id) = match self {
            Self::Label(id) => ("SELECT artist_id FROM label_artist WHERE label_id = $1", id),
            Self::Scene(qid) => ("SELECT artist_id FROM artist_fact WHERE origin_qid = $1", qid),
        };
        Ok(sqlx::query_scalar::<_, i32>(sql).bind(id).fetch_all(db).await?.into_iter().collect())
    }
}

/// How many of a station's people its radio plays from: what its dossier
/// offers the radio by.
pub(crate) async fn on_air(pool: &PgPool, dial: &Dial, roster: Roster) -> sqlx::Result<usize> {
    let Some(tuning) = dial.tuning(pool).await? else {
        return Ok(0);
    };
    let members = roster.members(pool).await?;
    Ok(among(&tuning.stars, &members).count())
}

/// The radio of a label: its roster's stars with a channel, in the order a
/// nebula's radio would play them.
async fn label_radio(State(state): State<AppState>, Path(id): Path<i32>, Query(query): Query<SeedQuery>) -> Response {
    roster_radio(&state, Roster::Label(id), query.seed).await
}

/// The radio of a scene: the same, for who comes from a place.
async fn scene_radio(State(state): State<AppState>, Path(qid): Path<i32>, Query(query): Query<SeedQuery>) -> Response {
    roster_radio(&state, Roster::Scene(qid), query.seed).await
}

async fn roster_radio(state: &AppState, roster: Roster, seed: u64) -> Response {
    let (kind, missing) = match roster {
        Roster::Label(_) => (Source::Label, Refusal::NoSuchLabel),
        Roster::Scene(_) => (Source::Scene, Refusal::NoSuchScene),
    };
    let name = match roster.name(&state.pool).await {
        Ok(Some(name)) => name,
        // As with a nebula: a station the canon does not have is a wrong
        // address, and an empty queue would read as a quiet one.
        Ok(None) => return missing.into_response(),
        Err(error) => return unreadable(&error),
    };
    let stations = async {
        let Some(tuning) = state.dial.tuning(&state.pool).await? else {
            return Ok(Vec::new());
        };
        let members = roster.members(&state.pool).await?;
        Ok(queue(among(&tuning.stars, &members), seed))
    };
    match stations.await {
        Ok(stations) => (StatusCode::OK, Json(Radio { name, kind, stations })).into_response(),
        Err(error) => unreadable(&error),
    }
}

/// The playable stars of a nebula: those whose main genre or style it is.
fn nebula<'a>(stars: &'a [Tuned], name: &'a str, kind: Kind) -> impl Iterator<Item = &'a Tuned> {
    stars.iter().filter(move |star| {
        let main = match kind {
            Kind::Genre => star.genre.as_deref(),
            Kind::Style => star.style.as_deref(),
        };
        main == Some(name)
    })
}

/// The playable stars of a roster.
fn among<'a>(stars: &'a [Tuned], members: &'a HashSet<i32>) -> impl Iterator<Item = &'a Tuned> {
    stars.iter().filter(|star| members.contains(&star.station.id))
}

/// A radio's stars, in the order it plays them.
///
/// A weighted shuffle (Efraimidis and Spirakis): each star draws a uniform
/// `u` and is ranked by `ln(u) / w`, which puts a star of weight `w` ahead of
/// others with exactly the odds a weighted draw would. The weight is the
/// star's brightness with a floor under it -- the radio favours the stars the
/// sky draws bright, and the floor keeps the faint ones on the air rather than
/// never reached.
fn queue<'a>(members: impl Iterator<Item = &'a Tuned>, seed: u64) -> Vec<Station> {
    let mut members: Vec<(f64, &Tuned)> = members
        .map(|star| {
            let weight = f64::from(star.brightness.max(RADIO_FLOOR));
            (unit(seed, star.station.id).ln() / weight, star)
        })
        .collect();
    members.sort_by(|a, b| b.0.total_cmp(&a.0).then(a.1.station.id.cmp(&b.1.station.id)));
    members.into_iter().take(RADIO_LENGTH).map(|(_, star)| star.station.clone()).collect()
}

/// The least weight a star plays with. Brightness runs from 1 at the hub of
/// the graph down to a few hundredths at its edge; below this the chance of
/// being played stops shrinking.
const RADIO_FLOOR: f32 = 0.05;

#[derive(Deserialize)]
struct SignalQuery {
    /// The listener's own calendar day, `YYYY-MM-DD`: the signal turns over at
    /// their midnight, not at the server's.
    day: String,
}

#[derive(Serialize)]
struct Signal {
    day: String,
    /// The day's signal first, then the stars a player falls back to, in
    /// order, when a channel will not play. Empty when nothing on this sky is
    /// both dark and playable.
    stars: Vec<Station>,
}

/// How many stars a signal carries. Measured on the canon, one channel in five
/// will not play in an embedded player, and on a page opened by a number more
/// than half -- silently, with no error. So a single star would leave the
/// signal mute one day in five; eight in a row are mute on no day worth
/// counting, and even by a number on one in a hundred.
const SIGNAL_CANDIDATES: usize = 8;

/// The signal of the day: one dark, playable star, the same for everyone on
/// the same day -- with the next few behind it, in the same order for
/// everyone, for when its channel will not play.
async fn signal(State(state): State<AppState>, Query(query): Query<SignalQuery>) -> Response {
    let Some(day) = julian_day(&query.day) else {
        return Refusal::DayMalformed.into_response();
    };
    match state.dial.tuning(&state.pool).await {
        Ok(tuning) => {
            let stars = tuning.map(|tuning| picks(&tuning.stars, day, SIGNAL_CANDIDATES)).unwrap_or_default();
            (StatusCode::OK, Json(Signal { day: query.day, stars })).into_response()
        }
        Err(error) => unreadable(&error),
    }
}

/// The most channels one report may name: more than a page finds silent
/// between two that play, since a radio gives up long before.
pub const MOST_SILENT: usize = 64;

#[derive(Deserialize)]
struct Silence {
    /// The channels, each by the uploads playlist the player was given.
    channels: Vec<String>,
}

/// The channels a listener's player got no answer from, once another had
/// played after them -- silence before that may as well be the connection.
///
/// Counted per account, and a channel leaves the air when enough of them say
/// the same: see `silent_channel` in the migrations for how many and for how
/// long. Nothing here asks `YouTube` anything (ADR 0038).
async fn report_silent(State(state): State<AppState>, headers: HeaderMap, Json(silence): Json<Silence>) -> Response {
    if silence.channels.is_empty() || silence.channels.len() > MOST_SILENT {
        return Refusal::ChannelsMalformed.into_response();
    }
    let user = match signed_in(&state.pool, &headers).await {
        Ok(user) => user,
        Err(refused) => return refused.into_response(),
    };
    let muted = match state.pool.acquire().await {
        Ok(mut connection) => keep_silence(&mut connection, user, &silence.channels).await,
        Err(error) => Err(error),
    };
    match muted {
        Ok(muted) => {
            if !muted.is_empty() {
                state.dial.mute(&muted).await;
            }
            StatusCode::NO_CONTENT.into_response()
        }
        Err(error) => {
            tracing::error!(%error, "silent channels could not be written down");
            Refusal::SilenceNotKept.into_response()
        }
    }
}

/// Writes one account's report down, and answers which of these channels are
/// off the air for everyone now.
///
/// Only channels the canon knows are kept: the rest is nobody's star, and a
/// table that takes any string is one that somebody will fill.
async fn keep_silence(connection: &mut PgConnection, user: i32, channels: &[String]) -> sqlx::Result<HashSet<String>> {
    sqlx::query(
        "INSERT INTO channel_silence (user_id, channel)
         SELECT DISTINCT $1, said.channel
         FROM unnest($2::text[]) said (channel)
         WHERE said.channel ~ '^UU[A-Za-z0-9_-]{22}$'
           AND EXISTS (
               SELECT 1 FROM artist_url u
               WHERE u.kind = 'youtube' AND u.url LIKE '%/channel/UC%'
                 AND substring(u.url FROM '/channel/UC([A-Za-z0-9_-]{22})') = substr(said.channel, 3)
           )
         ON CONFLICT (channel, user_id) DO UPDATE SET reported_on = current_date",
    )
    .bind(user)
    .bind(channels)
    .execute(&mut *connection)
    .await?;
    Ok(sqlx::query_scalar("SELECT channel FROM silent_channel WHERE channel = ANY($1)")
        .bind(channels)
        .fetch_all(&mut *connection)
        .await?
        .into_iter()
        .collect())
}

/// The dark stars of a day, in the day's order, the first `n` of them.
///
/// A shuffle of the dark keyed on the day: every star is ranked by the day
/// mixed with its id, so the same day on the same sky is the same list,
/// whoever asks. The day is mixed rather than used as an index, or
/// neighbouring days would walk the list a step at a time and every signal
/// would sit beside yesterday's.
fn picks(stars: &[Tuned], day: i32, n: usize) -> Vec<Station> {
    let salt = mix(u64::from(day.unsigned_abs()));
    let mut dark: Vec<&Tuned> = stars.iter().filter(|star| star.dark).collect();
    dark.sort_by_key(|star| (mix(salt ^ u64::from(star.station.id.unsigned_abs())), star.station.id));
    dark.into_iter().take(n).map(|star| star.station.clone()).collect()
}

/// `2026-09-25` -> its Julian day number, or `None` for anything that is not
/// a real date in that exact form.
fn julian_day(raw: &str) -> Option<i32> {
    let mut parts = raw.split('-');
    let (year, month, day) = (parts.next()?, parts.next()?, parts.next()?);
    if parts.next().is_some() || year.len() != 4 || month.len() != 2 || day.len() != 2 {
        return None;
    }
    let month = time::Month::try_from(month.parse::<u8>().ok()?).ok()?;
    let date = time::Date::from_calendar_date(year.parse().ok()?, month, day.parse().ok()?).ok()?;
    Some(date.to_julian_day())
}

/// A uniform draw in (0, 1) for one star under one seed.
///
/// Open at both ends: `ln(0)` is minus infinity, which would send a star to
/// the back of every queue whatever its weight.
fn unit(seed: u64, id: i32) -> f64 {
    let bits = mix(seed ^ u64::from(id.unsigned_abs()).wrapping_mul(0x9E37_79B9_7F4A_7C15)) >> 11;
    #[expect(clippy::cast_precision_loss, reason = "53 bits fit an f64 mantissa exactly")]
    let fraction = (bits as f64 + 0.5) / (1u64 << 53) as f64;
    fraction
}

/// `SplitMix64`'s finaliser: a fixed, portable scramble of 64 bits. Written
/// out rather than borrowed from `rand`, whose generators are free to change
/// their output between versions -- and a queue that reshuffled itself on a
/// dependency update would not be repeatable.
fn mix(value: u64) -> u64 {
    let mut z = value.wrapping_add(0x9E37_79B9_7F4A_7C15);
    z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
    z ^ (z >> 31)
}

fn unreadable(error: &sqlx::Error) -> Response {
    tracing::error!(%error, "the playable stars could not be read");
    Refusal::SkyUnreadable.into_response()
}

#[cfg(test)]
mod tests {
    use axum::body::Body;
    use axum::http::Request;
    use sqlx::postgres::PgPoolOptions;
    use tower::ServiceExt;

    use super::*;

    fn app() -> Router {
        let pool = PgPoolOptions::new()
            .acquire_timeout(std::time::Duration::from_secs(1))
            .connect_lazy("postgres://nobody:nowhere@127.0.0.1:1/lyrid")
            .expect("lazy pool creation does not touch the network");
        routes().with_state(AppState {
            pool,
            secure_cookie: false,
            public_url: "http://localhost:8080".to_string(),
            mailer: crate::mail::Mailer::Log,
            dial: Dial::default(),
            shapes: crate::far::Shapes::default(),
            listenbrainz: crate::scrobbling::Client::new("http://127.0.0.1:1"),
        })
    }

    fn star(id: i32, brightness: f32, style: &str, dark: bool) -> Tuned {
        Tuned {
            station: Station {
                id,
                mbid: uuid::Uuid::nil(),
                name: format!("Star {id}"),
                x: 0.0,
                y: 0.0,
                channels: vec![format!("UU{id:022}")],
            },
            brightness,
            dark,
            genre: Some("Funk / Soul".to_string()),
            style: Some(style.to_string()),
        }
    }

    #[test]
    fn a_radio_plays_only_its_own_nebula() {
        let stars = [star(1, 0.5, "Soul", false), star(2, 0.5, "Disco", false), star(3, 0.5, "Soul", false)];
        let ids: Vec<i32> = queue(nebula(&stars, "Soul", Kind::Style), 7).iter().map(|s| s.id).collect();
        assert_eq!(ids.len(), 2);
        assert!(!ids.contains(&2), "Disco is not Soul: {ids:?}");
        // The same name as a genre is a different nebula.
        assert_eq!(queue(nebula(&stars, "Soul", Kind::Genre), 7), Vec::new());
        assert_eq!(queue(nebula(&stars, "Funk / Soul", Kind::Genre), 7).len(), 3);
    }

    #[test]
    fn a_stations_radio_plays_its_roster_whatever_the_sound() {
        let stars = [star(1, 0.5, "Soul", false), star(2, 0.5, "Disco", false), star(3, 0.5, "Soul", false)];
        // 9 is on the roster and has no channel: nothing to play, and no gap.
        let roster = HashSet::from([1, 2, 9]);
        let mut ids: Vec<i32> = queue(among(&stars, &roster), 7).iter().map(|s| s.id).collect();
        ids.sort_unstable();
        assert_eq!(ids, vec![1, 2]);
        assert_eq!(among(&stars, &roster).count(), 2, "what the dossier offers is what the radio plays");
        assert_eq!(queue(among(&stars, &HashSet::new()), 7), Vec::new());
    }

    #[test]
    fn the_same_seed_is_the_same_queue_and_another_seed_is_not() {
        let stars: Vec<Tuned> = (1..=40).map(|id| star(id, 0.3, "Soul", false)).collect();
        let order = |seed| queue(nebula(&stars, "Soul", Kind::Style), seed).iter().map(|s| s.id).collect::<Vec<_>>();
        assert_eq!(order(11), order(11));
        assert_ne!(order(11), order(12));
    }

    #[test]
    fn a_bright_star_comes_on_the_air_sooner_than_a_faint_one() {
        // One hub and nineteen faint stars; over many radios the hub should
        // lead far more often than one in twenty. Uniform weights would put it
        // first about 5% of the time.
        let mut stars = vec![star(1, 1.0, "Soul", false)];
        stars.extend((2..=20).map(|id| star(id, RADIO_FLOOR, "Soul", false)));
        let first = (0..2000).filter(|seed| queue(nebula(&stars, "Soul", Kind::Style), *seed)[0].id == 1).count();
        // 1.0 against nineteen stars of 0.05: the hub leads about half the time.
        assert!(first > 800, "the hub led only {first} of 2000 radios");
        // And the faint ones are still played rather than starved.
        let faint_first = 2000 - first;
        assert!(faint_first > 400, "faint stars led only {faint_first} of 2000 radios");
    }

    #[test]
    fn a_style_too_small_for_a_radio_offers_its_genre() {
        let mut stars: Vec<Tuned> = (1..=3).map(|id| star(id, 0.3, "Northern Soul", false)).collect();
        let offer = |stars: &[Tuned]| playable(stars, Some("Funk / Soul"), Some("Northern Soul"));
        // Three channels is a loop, not a radio: the genre plays instead.
        assert_eq!(offer(&stars).map(|nebula| nebula.kind), Some(Kind::Genre));
        stars.extend((4..=i32::try_from(RADIO_MIN).unwrap()).map(|id| star(id, 0.3, "Northern Soul", false)));
        assert_eq!(
            offer(&stars),
            Some(Nebula {
                name: "Northern Soul".to_string(),
                kind: Kind::Style
            })
        );
        // Nothing playable at all is no offer, not an empty radio.
        assert_eq!(playable(&stars, Some("Jazz"), Some("Bop")), None);
    }

    #[test]
    fn a_queue_stops_at_its_length() {
        let stars: Vec<Tuned> = (1..=120).map(|id| star(id, 0.3, "Soul", false)).collect();
        let played = queue(nebula(&stars, "Soul", Kind::Style), 1);
        assert_eq!(played.len(), RADIO_LENGTH);
        let mut ids: Vec<i32> = played.iter().map(|s| s.id).collect();
        ids.sort_unstable();
        ids.dedup();
        assert_eq!(ids.len(), RADIO_LENGTH, "no station twice in one queue");
    }

    #[test]
    fn the_signal_comes_only_from_the_dark() {
        let stars: Vec<Tuned> = (1..=50).map(|id| star(id, 0.3, "Soul", id % 5 == 0)).collect();
        for day in 2_460_000..2_460_200 {
            let signal = picks(&stars, day, SIGNAL_CANDIDATES);
            assert_eq!(signal.len(), SIGNAL_CANDIDATES);
            assert!(signal.iter().all(|star| star.id % 5 == 0), "day {day} picked a lit star: {signal:?}");
            let mut ids: Vec<i32> = signal.iter().map(|star| star.id).collect();
            ids.sort_unstable();
            ids.dedup();
            assert_eq!(ids.len(), SIGNAL_CANDIDATES, "no star twice in one day's signal");
        }
        let lit: Vec<Tuned> = (1..=5).map(|id| star(id, 0.3, "Soul", false)).collect();
        assert!(picks(&lit, 2_460_000, SIGNAL_CANDIDATES).is_empty(), "a sky with no dark has no signal");
    }

    #[test]
    fn one_day_is_one_signal_and_the_days_move_it() {
        let stars: Vec<Tuned> = (1..=500).map(|id| star(id, 0.3, "Soul", true)).collect();
        let signal = |day| picks(&stars, day, SIGNAL_CANDIDATES)[0].id;
        let today = signal(2_461_309);
        assert_eq!(signal(2_461_309), today);
        // A week of signals: mixed days rather than neighbours of each other.
        let week: Vec<i32> = (2_461_309..2_461_316).map(signal).collect();
        let mut distinct = week.clone();
        distinct.sort_unstable();
        distinct.dedup();
        assert!(distinct.len() >= 6, "a week of signals repeated itself: {week:?}");
        assert!(week.windows(2).any(|pair| (pair[0] - pair[1]).abs() > 1), "signals walk the list: {week:?}");
    }

    #[test]
    fn a_day_is_read_whole_or_not_at_all() {
        assert_eq!(julian_day("2026-09-25"), Some(2_461_309));
        assert_eq!(julian_day("2026-02-30"), None, "not a real date");
        assert_eq!(julian_day("2026-9-25"), None, "not the exact form");
        assert_eq!(julian_day("2026-09-25T00:00"), None);
        assert_eq!(julian_day("2026-09"), None);
        assert_eq!(julian_day(""), None);
    }

    #[test]
    fn a_draw_never_reaches_either_end() {
        for seed in [0, 1, u64::MAX] {
            for id in [0, 1, i32::MAX, i32::MIN] {
                let u = unit(seed, id);
                assert!(u > 0.0 && u < 1.0, "unit({seed}, {id}) = {u}");
            }
        }
    }

    #[test]
    fn a_channel_taken_off_the_air_takes_its_star_only_when_it_was_the_last() {
        let mut two = star(1, 0.5, "Soul", false);
        two.station.channels = vec!["UUone".to_string(), "UUtwo".to_string()];
        let mut one = star(2, 0.5, "Soul", false);
        one.station.channels = vec!["UUone".to_string()];
        let mut tuning = Tuning::of(Vec::new());
        tuning.stars = vec![two, one, star(3, 0.5, "Soul", false)];

        let left = tuning.without(&HashSet::from(["UUone".to_string()]));
        assert_eq!(left.stars.iter().map(|star| star.station.id).collect::<Vec<_>>(), [1, 3]);
        assert_eq!(left.stars[0].station.channels, ["UUtwo"]);
    }

    #[tokio::test]
    async fn a_report_of_silence_is_weighed_before_the_database() {
        let ask = |body: String| {
            Request::post("/api/me/silent-channels")
                .header("content-type", "application/json")
                .body(Body::from(body))
                .unwrap()
        };
        let long = serde_json::json!({ "channels": vec!["UU"; MOST_SILENT + 1] }).to_string();
        for body in [r#"{"channels":[]}"#.to_string(), long] {
            let response = app().oneshot(ask(body)).await.unwrap();
            assert_eq!(response.status(), StatusCode::BAD_REQUEST);
        }
        // Well-formed, and from nobody: only an account's word is counted.
        let response = app().oneshot(ask(r#"{"channels":["UUaaaaaaaaaaaaaaaaaaaaaa"]}"#.to_string())).await.unwrap();
        assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
    }

    #[tokio::test]
    async fn a_signal_without_a_day_is_a_bad_request_before_the_database() {
        let response = app()
            .oneshot(Request::get("/api/signal?day=yesterday").body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    }

    #[tokio::test]
    async fn a_stations_radio_needs_a_number_and_a_seed() {
        for path in [
            "/api/labels/motown/radio?seed=1",
            "/api/scenes/Q18125/radio?seed=1",
            "/api/labels/1/radio",
            "/api/scenes/1/radio?seed=soul",
        ] {
            let response = app().oneshot(Request::get(path).body(Body::empty()).unwrap()).await.unwrap();
            assert_eq!(response.status(), StatusCode::BAD_REQUEST, "{path}");
        }
    }

    #[tokio::test]
    async fn a_radio_needs_a_kind_it_knows() {
        let response = app()
            .oneshot(Request::get("/api/radio?name=Soul&kind=mood&seed=1").body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    }

    /// Reads a tuning from rows of its own, then rolls them back.
    ///
    /// The SQL is where "main", "placed" and "dark" are decided, so it runs
    /// against Postgres rather than being described to a mock. Without a test
    /// database it says so and does not pass for a reason it did not check.
    #[tokio::test]
    async fn the_tuning_holds_placed_channels_with_their_main_style_and_the_dark() {
        let _ = dotenvy::dotenv();
        let Ok(url) = std::env::var("LYRID_TEST_DATABASE_URL") else {
            eprintln!("LYRID_TEST_DATABASE_URL is not set: the tuning query was NOT checked against a database");
            return;
        };
        let pool = PgPoolOptions::new().max_connections(1).connect(&url).await.expect("test database");
        sqlx::migrate!().run(&pool).await.expect("migrations apply");
        let mut tx = pool.begin().await.unwrap();

        // Ids far above anything MusicBrainz issues.
        let (hub, faint, silent, unplaced) = (2_000_000_101, 2_000_000_102, 2_000_000_103, 2_000_000_104);
        for id in [hub, faint, silent, unplaced] {
            sqlx::query("INSERT INTO artist (id, mbid, name, sort_name) VALUES ($1, gen_random_uuid(), $2, $2)")
                .bind(id)
                .bind(format!("Fixture {id}"))
                .execute(&mut *tx)
                .await
                .unwrap();
        }

        let metric: i16 = sqlx::query_scalar("INSERT INTO similarity_metric (key, description) VALUES ('fixture-metric', 'fixture') RETURNING id")
            .fetch_one(&mut *tx)
            .await
            .unwrap();
        let layout: i16 =
            sqlx::query_scalar("INSERT INTO sky_layout (key, metric_id, description, seed) VALUES ('fixture-layout', $1, 'fixture', 1) RETURNING id")
                .bind(metric)
                .fetch_one(&mut *tx)
                .await
                .unwrap();
        for (id, listeners) in [(hub, 9_i32), (faint, 1), (silent, 5)] {
            sqlx::query("INSERT INTO artist_position (layout_id, artist_id, x, y) VALUES ($1, $2, 1, 2)")
                .bind(layout)
                .bind(id)
                .execute(&mut *tx)
                .await
                .unwrap();
            sqlx::query("INSERT INTO artist_listeners (artist_id, listeners, listens) VALUES ($1, $2, $2)")
                .bind(id)
                .bind(listeners)
                .execute(&mut *tx)
                .await
                .unwrap();
        }

        let channel = |id: i32, rest: &str| {
            sqlx::query("INSERT INTO artist_url (artist_id, kind, url) VALUES ($1, 'youtube', $2)")
                .bind(id)
                .bind(format!("https://www.youtube.com/channel/UC{rest}"))
        };
        channel(hub, "aaaaaaaaaaaaaaaaaaaaaa").execute(&mut *tx).await.unwrap();
        // A second channel: one station, not two.
        channel(hub, "bbbbbbbbbbbbbbbbbbbbbb").execute(&mut *tx).await.unwrap();
        channel(faint, "cccccccccccccccccccccc").execute(&mut *tx).await.unwrap();
        // A channel with no place on the sky cannot be flown to.
        channel(unplaced, "dddddddddddddddddddddd").execute(&mut *tx).await.unwrap();
        // `silent` has only a handle, which names a channel without its id.
        sqlx::query("INSERT INTO artist_url (artist_id, kind, url) VALUES ($1, 'youtube', 'https://www.youtube.com/@silent')")
            .bind(silent)
            .execute(&mut *tx)
            .await
            .unwrap();

        let style = |name: &'static str| {
            sqlx::query_scalar::<_, i32>(
                "INSERT INTO genre (name, is_style) VALUES ($1, true)
                 ON CONFLICT (name, is_style) DO UPDATE SET name = EXCLUDED.name RETURNING id",
            )
            .bind(name)
        };
        let soul = style("Fixture Soul").fetch_one(&mut *tx).await.unwrap();
        let disco = style("Fixture Disco").fetch_one(&mut *tx).await.unwrap();
        // The hub is mostly soul with a disco sideline; the faint star is disco.
        for (artist, genre, releases) in [(hub, soul, 30), (hub, disco, 4), (faint, disco, 7)] {
            sqlx::query("INSERT INTO artist_genre (artist_id, genre_id, releases) VALUES ($1, $2, $3)")
                .bind(artist)
                .bind(genre)
                .bind(releases)
                .execute(&mut *tx)
                .await
                .unwrap();
        }

        let key = latest_layout(&mut tx).await.unwrap().expect("the fixture layout is the newest");
        assert_eq!(key.id, layout);
        // Two lit stars: the hub and `silent`; the faint one is past them.
        let tuning = tune(&mut tx, key, 2).await.expect("the query runs and decodes");
        let ids: Vec<i32> = tuning.stars.iter().map(|star| star.station.id).collect();
        assert_eq!(ids, vec![hub, faint], "placed, with an embeddable channel, once each");

        let hub_star = &tuning.stars[0];
        assert_eq!(
            hub_star.station.channels,
            ["UUaaaaaaaaaaaaaaaaaaaaaa", "UUbbbbbbbbbbbbbbbbbbbbbb"],
            "both, in the order to try them"
        );
        assert_eq!(hub_star.style.as_deref(), Some("Fixture Soul"), "the main style, not the sideline");
        assert!((hub_star.brightness - 1.0).abs() < 1e-6, "the brightest star is 1");
        assert!(!hub_star.dark);
        assert!(tuning.stars[1].dark, "the third brightest is past the two lit ones");
        assert!((tuning.brightest - 9.0).abs() < 1e-6, "the hub is the brightest placed star");
        assert_eq!(
            queue(nebula(&tuning.stars, "Fixture Disco", Kind::Style), 3)
                .iter()
                .map(|s| s.id)
                .collect::<Vec<_>>(),
            vec![faint]
        );

        stations_play_their_roster(&mut tx, &tuning, [hub, faint, silent]).await;
        silent_channels_leave_the_air(&mut tx, key, [hub, faint]).await;

        tx.rollback().await.unwrap();
    }

    /// What listeners say of the channels above: it takes three of them, each
    /// with a confirmed address and none of them twice, and it runs out.
    async fn silent_channels_leave_the_air(connection: &mut PgConnection, key: LayoutKey, stars: [i32; 2]) {
        let [hub, faint] = stars;
        let (first, second, only) = ("UUaaaaaaaaaaaaaaaaaaaaaa", "UUbbbbbbbbbbbbbbbbbbbbbb", "UUcccccccccccccccccccccc");
        let mut listeners = Vec::new();
        for (name, confirmed) in [("a", true), ("b", true), ("c", true), ("unconfirmed", false)] {
            let id: i32 = sqlx::query_scalar(
                "INSERT INTO app_user (email, password_hash, email_confirmed_at)
                 VALUES ($1, 'x', CASE WHEN $2 THEN now() END) RETURNING id",
            )
            .bind(format!("silence-{name}@example.com"))
            .bind(confirmed)
            .fetch_one(&mut *connection)
            .await
            .unwrap();
            listeners.push(id);
        }
        let said: Vec<String> = [first, only, "UUeeeeeeeeeeeeeeeeeeeeee", "not a channel"].map(str::to_string).to_vec();
        let nobody = HashSet::new();

        assert_eq!(keep_silence(connection, listeners[0], &said).await.unwrap(), nobody);
        assert_eq!(
            keep_silence(connection, listeners[0], &said).await.unwrap(),
            nobody,
            "one person twice is one person"
        );
        assert_eq!(keep_silence(connection, listeners[1], &said).await.unwrap(), nobody);
        assert_eq!(
            keep_silence(connection, listeners[3], &said).await.unwrap(),
            nobody,
            "an address nobody confirmed does not count"
        );
        let kept: Vec<String> = sqlx::query_scalar("SELECT DISTINCT channel FROM channel_silence ORDER BY channel")
            .fetch_all(&mut *connection)
            .await
            .unwrap();
        assert_eq!(kept, [first, only], "only channels of the canon are kept");

        let muted = keep_silence(connection, listeners[2], &said).await.unwrap();
        assert_eq!(muted, HashSet::from([first.to_string(), only.to_string()]));

        let tuning = tune(&mut *connection, key, 2).await.unwrap();
        let on_air: Vec<(i32, &[String])> = tuning.stars.iter().map(|star| (star.station.id, star.station.channels.as_slice())).collect();
        assert_eq!(
            on_air,
            [(hub, [second.to_string()].as_slice())],
            "{faint} had one channel, and is no station now"
        );

        // A month later nobody has said it since.
        sqlx::query("UPDATE channel_silence SET reported_on = current_date - 30")
            .execute(&mut *connection)
            .await
            .unwrap();
        assert_eq!(tune(&mut *connection, key, 2).await.unwrap().stars.len(), 2, "both are tried again");
        assert_eq!(
            keep_silence(connection, listeners[0], &said).await.unwrap(),
            nobody,
            "the month starts from one listener again"
        );
    }

    /// A label and a scene holding the same three stars, on the tuning above:
    /// the two with a channel are on the air, the one without is not, and the
    /// name is the one the dossier is headed with.
    async fn stations_play_their_roster(connection: &mut PgConnection, tuning: &Tuning, stars: [i32; 3]) {
        let [hub, faint, _silent] = stars;
        let (label, scene) = (2_000_000_201, 2_000_000_202);
        sqlx::query("INSERT INTO label (id, name) VALUES ($1, 'Fixture Records (2)')")
            .bind(label)
            .execute(&mut *connection)
            .await
            .unwrap();
        sqlx::query("INSERT INTO wikidata_item (qid, label) VALUES ($1, 'Fixture Town')")
            .bind(scene)
            .execute(&mut *connection)
            .await
            .unwrap();
        for id in stars {
            sqlx::query("INSERT INTO label_artist (label_id, artist_id, releases) VALUES ($1, $2, 1)")
                .bind(label)
                .bind(id)
                .execute(&mut *connection)
                .await
                .unwrap();
            sqlx::query("INSERT INTO artist_fact (artist_id, origin_qid) VALUES ($1, $2)")
                .bind(id)
                .bind(scene)
                .execute(&mut *connection)
                .await
                .unwrap();
        }
        for (roster, name) in [(Roster::Label(label), "Fixture Records"), (Roster::Scene(scene), "Fixture Town")] {
            assert_eq!(roster.name(&mut *connection).await.unwrap().as_deref(), Some(name));
            let members = roster.members(&mut *connection).await.unwrap();
            assert_eq!(members.len(), 3, "{roster:?}");
            let mut playing: Vec<i32> = queue(among(&tuning.stars, &members), 3).iter().map(|s| s.id).collect();
            playing.sort_unstable();
            assert_eq!(playing, vec![hub, faint], "{roster:?}");
        }
        assert_eq!(Roster::Label(label + 9).name(&mut *connection).await.unwrap(), None);
    }
}
