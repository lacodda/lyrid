//! The far instruments, as the browser asks for them: the telescope and its
//! looks, the probes and what they have read, and the radio from the dark.
//!
//! Everything here needs a session, like the rest of a person's progress. See
//! `crate::far` for what the instruments are and ADR 0036 for why.

use axum::extract::State;
use axum::http::HeaderMap;
use axum::response::{IntoResponse, Response};
use axum::{Json, Router, routing::get, routing::post};
use serde::{Deserialize, Serialize};
use time::OffsetDateTime;
use time::format_description::well_known::Rfc3339;
use uuid::Uuid;

use super::listening::Station;
use super::refusal::Refusal;
use super::scrobbling::signed_in;
use crate::app::AppState;
use crate::far::{self, FIELD, LOOK_PRICE, Look, Probe, Probes, Reading, Thread};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/me/telescope", get(telescope))
        .route("/api/me/telescope/looks", post(look))
        .route("/api/me/probes", get(probes).post(launch))
        .route("/api/me/signal", get(signal))
}

/// Where an instrument is pointed: a place on the sky on show, in layout
/// units. The server finds the star nearest to it.
#[derive(Deserialize)]
struct Aim {
    x: f32,
    y: f32,
}

fn stamp(at: OffsetDateTime) -> String {
    at.format(&Rfc3339).unwrap_or_else(|_| at.to_string())
}

// ------------------------------------------------------------- the telescope

/// The telescope: what a look costs and covers, and the looks taken.
#[derive(Serialize)]
struct TelescopeView {
    /// In light.
    price: i32,
    /// How far around its middle a look reaches, in layout units.
    field: f32,
    looks: Vec<LookView>,
}

#[derive(Serialize)]
struct LookView {
    x: f32,
    y: f32,
    /// `[x, y, x, y]` each: the shape of the field, and no star's name.
    threads: Vec<Thread>,
    looked_at: String,
}

impl From<Look> for LookView {
    fn from(look: Look) -> Self {
        Self {
            x: look.x,
            y: look.y,
            threads: look.threads,
            looked_at: stamp(look.looked_at),
        }
    }
}

async fn telescope(State(state): State<AppState>, headers: HeaderMap) -> Response {
    let user = match signed_in(&state.pool, &headers).await {
        Ok(user) => user,
        Err(refused) => return refused.into_response(),
    };
    let read = match state.pool.acquire().await {
        Ok(mut conn) => far::looks(&mut conn, &state.shapes, user).await,
        Err(error) => Err(error),
    };
    match read {
        Ok(Some(looks)) => Json(TelescopeView {
            price: LOOK_PRICE,
            field: FIELD,
            looks: looks.into_iter().map(LookView::from).collect(),
        })
        .into_response(),
        Ok(None) => Refusal::NoShip.into_response(),
        Err(error) => {
            tracing::error!(%error, "failed to read the looks of a telescope");
            Refusal::TelescopeUnreadable.into_response()
        }
    }
}

async fn look(State(state): State<AppState>, headers: HeaderMap, Json(at): Json<Aim>) -> Response {
    let user = match signed_in(&state.pool, &headers).await {
        Ok(user) => user,
        Err(refused) => return refused.into_response(),
    };
    let looked = match state.pool.acquire().await {
        Ok(mut conn) => far::look(&mut conn, &state.shapes, user, at.x, at.y).await,
        Err(error) => Err(error),
    };
    match looked {
        Ok(Ok(look)) => Json(LookView::from(look)).into_response(),
        Ok(Err(declined)) => Refusal::from(declined).into_response(),
        Err(error) => {
            tracing::error!(%error, "failed to look through a telescope");
            Refusal::LookNotTaken.into_response()
        }
    }
}

// ---------------------------------------------------------------- the probes

/// How many of the probes are listed, the newest of them: what the panel says
/// about the bay. What older ones read stays in `readings`.
const LISTED: usize = 4;

#[derive(Serialize)]
struct ProbesView {
    /// How many probes can be out at once; none before the bay is bought.
    bays: i64,
    /// The newest first.
    probes: Vec<ProbeView>,
    /// Every star read so far, by any probe, in the order they were read.
    readings: Vec<ReadingView>,
}

#[derive(Serialize)]
struct ProbeView {
    id: i32,
    /// Where it was sent, or `null` when the sky on show does not hold that
    /// star. Who is there is for the readings to say.
    x: Option<f32>,
    y: Option<f32>,
    launched_at: String,
    /// How many stars it set out to read, and how many it has.
    reads: usize,
    read: usize,
    /// When it reads the next, or `null` once it is back.
    next_at: Option<String>,
    back_at: String,
}

#[derive(Serialize)]
struct ReadingView {
    id: i32,
    mbid: Uuid,
    name: String,
    x: f32,
    y: f32,
    probe: i32,
    read_at: String,
}

impl From<Reading> for ReadingView {
    fn from(reading: Reading) -> Self {
        Self {
            id: reading.id,
            mbid: reading.mbid,
            name: reading.name,
            x: reading.x,
            y: reading.y,
            probe: reading.probe,
            read_at: stamp(reading.read_at),
        }
    }
}

fn probe_view(probe: &Probe, now: OffsetDateTime) -> ProbeView {
    ProbeView {
        id: probe.id,
        x: probe.place.map(|(x, _)| x),
        y: probe.place.map(|(_, y)| y),
        launched_at: stamp(probe.launched_at),
        reads: probe.reads.len(),
        read: probe.read_by(now),
        next_at: probe.next_at(now).map(stamp),
        back_at: stamp(probe.back_at()),
    }
}

fn probes_view(probes: Probes, now: OffsetDateTime) -> ProbesView {
    ProbesView {
        bays: probes.bays,
        probes: probes.log.iter().rev().take(LISTED).map(|probe| probe_view(probe, now)).collect(),
        readings: probes.readings.into_iter().map(ReadingView::from).collect(),
    }
}

async fn probes(State(state): State<AppState>, headers: HeaderMap) -> Response {
    let user = match signed_in(&state.pool, &headers).await {
        Ok(user) => user,
        Err(refused) => return refused.into_response(),
    };
    let now = OffsetDateTime::now_utc();
    let read = match state.pool.acquire().await {
        Ok(mut conn) => far::probes(&mut conn, user, now).await,
        Err(error) => Err(error),
    };
    match read {
        Ok(Some(probes)) => Json(probes_view(probes, now)).into_response(),
        Ok(None) => Refusal::NoShip.into_response(),
        Err(error) => {
            tracing::error!(%error, "failed to read the probes");
            Refusal::ProbesUnreadable.into_response()
        }
    }
}

/// Sends a probe, and answers with the bay after it.
async fn launch(State(state): State<AppState>, headers: HeaderMap, Json(at): Json<Aim>) -> Response {
    let user = match signed_in(&state.pool, &headers).await {
        Ok(user) => user,
        Err(refused) => return refused.into_response(),
    };
    let now = OffsetDateTime::now_utc();
    let mut conn = match state.pool.acquire().await {
        Ok(conn) => conn,
        Err(error) => {
            tracing::error!(%error, "failed to send a probe");
            return Refusal::ProbeNotSent.into_response();
        }
    };
    match far::launch(&mut conn, user, at.x, at.y, now).await {
        Ok(Ok(())) => {}
        Ok(Err(declined)) => return Refusal::from(declined).into_response(),
        Err(error) => {
            tracing::error!(%error, "failed to send a probe");
            return Refusal::ProbeNotSent.into_response();
        }
    }
    match far::probes(&mut conn, user, now).await {
        Ok(Some(probes)) => Json(probes_view(probes, now)).into_response(),
        Ok(None) => Refusal::NoShip.into_response(),
        Err(error) => {
            tracing::error!(%error, "failed to read the probes after one was sent");
            Refusal::ProbesUnreadable.into_response()
        }
    }
}

// ----------------------------------------------------- the radio from the dark

/// A signal out of the dark: the star to play first, and those behind it for
/// when its channel will not play. Empty when nothing unheard can play.
#[derive(Serialize)]
struct SignalView {
    stars: Vec<Station>,
}

async fn signal(State(state): State<AppState>, headers: HeaderMap) -> Response {
    let user = match signed_in(&state.pool, &headers).await {
        Ok(user) => user,
        Err(refused) => return refused.into_response(),
    };
    let tuned = match state.dial.tuning(&state.pool).await {
        Ok(tuning) => match state.pool.acquire().await {
            Ok(mut conn) => far::tune_in(&mut conn, user, tuning.as_deref()).await,
            Err(error) => Err(error),
        },
        Err(error) => Err(error),
    };
    match tuned {
        Ok(Ok(stars)) => Json(SignalView { stars }).into_response(),
        Ok(Err(declined)) => Refusal::from(declined).into_response(),
        Err(error) => {
            tracing::error!(%error, "failed to tune in to the dark");
            Refusal::SkyUnreadable.into_response()
        }
    }
}

#[cfg(test)]
mod tests {
    use axum::body::Body;
    use axum::http::{Request, StatusCode};
    use sqlx::postgres::PgPoolOptions;
    use tower::ServiceExt;

    use super::*;

    fn app() -> Router {
        routes().with_state(AppState {
            pool: PgPoolOptions::new()
                .acquire_timeout(std::time::Duration::from_secs(1))
                .connect_lazy("postgres://nobody:nowhere@127.0.0.1:1/lyrid")
                .expect("lazy pool creation does not touch the network"),
            secure_cookie: false,
            public_url: "http://localhost:8080".to_string(),
            mailer: crate::mail::Mailer::Log,
            dial: crate::api::listening::Dial::default(),
            shapes: crate::far::Shapes::default(),
            listenbrainz: crate::scrobbling::Client::new("http://127.0.0.1:1"),
        })
    }

    async fn status(method: &str, uri: &str, body: &str) -> StatusCode {
        let request = Request::builder()
            .method(method)
            .uri(uri)
            .header("content-type", "application/json")
            .body(Body::from(body.to_string()))
            .unwrap();
        app().oneshot(request).await.unwrap().status()
    }

    #[tokio::test]
    async fn the_far_instruments_are_nobody_elses_to_read_or_point() {
        // No session cookie: answered before the database is ever asked, which
        // the dead pool proves.
        for (method, uri, body) in [
            ("GET", "/api/me/telescope", ""),
            ("POST", "/api/me/telescope/looks", r#"{"x":0,"y":0}"#),
            ("GET", "/api/me/probes", ""),
            ("POST", "/api/me/probes", r#"{"x":0,"y":0}"#),
            ("GET", "/api/me/signal", ""),
        ] {
            assert_eq!(status(method, uri, body).await, StatusCode::UNAUTHORIZED, "{method} {uri}");
        }
    }

    #[tokio::test]
    async fn an_instrument_is_pointed_at_a_place() {
        for uri in ["/api/me/telescope/looks", "/api/me/probes"] {
            for body in [r"{}", r#"{"x":1}"#, r#"{"x":"east","y":0}"#] {
                assert!(status("POST", uri, body).await.is_client_error(), "{uri} {body}");
            }
        }
    }

    #[test]
    fn a_probe_still_out_says_when_it_reads_next_and_one_back_does_not() {
        let launched_at = OffsetDateTime::from_unix_timestamp(1_000_000).unwrap();
        let probe = Probe {
            id: 1,
            place: None,
            reads: vec![Uuid::from_u128(1), Uuid::from_u128(2)],
            launched_at,
        };
        let out = probe_view(&probe, launched_at + time::Duration::minutes(90));
        assert_eq!((out.read, out.reads), (1, 2));
        assert_eq!(out.next_at, Some(stamp(launched_at + time::Duration::hours(2))));
        let back = probe_view(&probe, launched_at + time::Duration::hours(2));
        assert_eq!((back.read, back.next_at), (2, None));
    }
}
