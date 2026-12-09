//! The ship, as the browser asks for it: where it stands, what it holds, where
//! it can go, and flying it.
//!
//! Everything here needs a session, like the rest of a person's progress. See
//! `crate::ship` for what the ship is and ADR 0032 for why.

use axum::extract::State;
use axum::http::HeaderMap;
use axum::response::{IntoResponse, Response};
use axum::{Json, Router, routing::get, routing::post};
use serde::{Deserialize, Serialize};
use time::OffsetDateTime;
use time::format_description::well_known::Rfc3339;
use uuid::Uuid;

use super::refusal::Refusal;
use super::scrobbling::signed_in;
use crate::app::AppState;
use crate::expedition::Port;
use crate::ship::{self, BLIND, Flight, HOP, Heading, Kind, Outcome, Route, Ship, TANK};

pub fn routes() -> Router<AppState> {
    Router::new().route("/api/me/ship", get(show)).route("/api/me/ship/flights", post(fly))
}

/// The ship as the panel and the sky draw it.
#[derive(Serialize)]
struct ShipView {
    star: Port,
    fuel: i16,
    tank: i16,
    costs: Costs,
    /// How many routes the drive reaches from a star: eight, and four more for
    /// each stage of the engine.
    reach: i64,
    routes: Vec<Route>,
    /// The last flight, or `null` before the first.
    last: Option<FlightView>,
}

/// What each way of flying burns, so the interface never has its own copy.
#[derive(Serialize)]
struct Costs {
    hop: i16,
    blind: i16,
}

#[derive(Serialize)]
struct FlightView {
    kind: Kind,
    outcome: Outcome,
    from: Uuid,
    to: Option<Uuid>,
    cost: i16,
    at: String,
}

impl From<Ship> for ShipView {
    fn from(ship: Ship) -> Self {
        Self {
            star: ship.star,
            fuel: ship.fuel,
            tank: TANK,
            costs: Costs { hop: HOP, blind: BLIND },
            reach: ship.reach,
            routes: ship.routes,
            last: ship.last.map(FlightView::from),
        }
    }
}

impl From<Flight> for FlightView {
    fn from(flight: Flight) -> Self {
        Self {
            kind: flight.kind,
            outcome: flight.outcome,
            from: flight.from,
            to: flight.to,
            cost: flight.cost,
            at: stamp(flight.at),
        }
    }
}

fn stamp(at: OffsetDateTime) -> String {
    at.format(&Rfc3339).unwrap_or_else(|_| at.to_string())
}

async fn show(State(state): State<AppState>, headers: HeaderMap) -> Response {
    let user = match signed_in(&state.pool, &headers).await {
        Ok(user) => user,
        Err(refused) => return refused.into_response(),
    };
    let read = match state.pool.acquire().await {
        Ok(mut conn) => ship::ship(&mut conn, user).await,
        Err(error) => Err(error),
    };
    match read {
        Ok(Some(ship)) => Json(ShipView::from(ship)).into_response(),
        Ok(None) => Refusal::NoShip.into_response(),
        Err(error) => {
            tracing::error!(%error, "failed to read a ship");
            Refusal::ShipUnreadable.into_response()
        }
    }
}

/// Where to fly: along a route to a star, or blind.
#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
enum Asked {
    Hop {
        /// The MusicBrainz id of a star among the routes.
        to: Uuid,
    },
    Blind,
}

/// The flight that was made, and the ship as it stands after it.
#[derive(Serialize)]
struct Flown {
    flight: FlightView,
    ship: ShipView,
}

async fn fly(State(state): State<AppState>, headers: HeaderMap, Json(asked): Json<Asked>) -> Response {
    let user = match signed_in(&state.pool, &headers).await {
        Ok(user) => user,
        Err(refused) => return refused.into_response(),
    };
    let heading = match asked {
        Asked::Hop { to } => Heading::Hop(to),
        Asked::Blind => Heading::Blind,
    };
    let mut conn = match state.pool.acquire().await {
        Ok(conn) => conn,
        Err(error) => {
            tracing::error!(%error, "failed to fly a ship");
            return Refusal::FlightNotMade.into_response();
        }
    };
    let flight = match ship::fly(&mut conn, user, heading).await {
        Ok(Ok(flight)) => flight,
        Ok(Err(declined)) => return Refusal::from(declined).into_response(),
        Err(error) => {
            tracing::error!(%error, "failed to fly a ship");
            return Refusal::FlightNotMade.into_response();
        }
    };
    match ship::ship(&mut conn, user).await {
        Ok(Some(ship)) => Json(Flown {
            flight: FlightView::from(flight),
            ship: ShipView::from(ship),
        })
        .into_response(),
        Ok(None) => Refusal::NoShip.into_response(),
        Err(error) => {
            tracing::error!(%error, "failed to read a ship just flown");
            Refusal::FlightNotReadBack.into_response()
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
    async fn a_ship_is_nobody_elses_to_read_or_fly() {
        // No session cookie: answered before the database is ever asked, which
        // the dead pool proves.
        assert_eq!(status("GET", "/api/me/ship", "").await, StatusCode::UNAUTHORIZED);
        assert_eq!(status("POST", "/api/me/ship/flights", r#"{"kind":"blind"}"#).await, StatusCode::UNAUTHORIZED);
        assert_eq!(
            status("POST", "/api/me/ship/flights", r#"{"kind":"hop","to":"00000000-0000-0000-0000-000000000001"}"#).await,
            StatusCode::UNAUTHORIZED
        );
    }

    #[tokio::test]
    async fn a_flight_says_how_and_where() {
        for body in [r"{}", r#"{"kind":"warp"}"#, r#"{"kind":"hop"}"#, r#"{"kind":"hop","to":"not-a-uuid"}"#] {
            assert!(status("POST", "/api/me/ship/flights", body).await.is_client_error(), "{body}");
        }
    }

    #[test]
    fn a_flight_is_read_from_its_kind() {
        let hop: Asked = serde_json::from_str(r#"{"kind":"hop","to":"00000000-0000-0000-0000-000000000001"}"#).unwrap();
        assert!(matches!(hop, Asked::Hop { to } if to == Uuid::from_u128(1)));
        assert!(matches!(serde_json::from_str::<Asked>(r#"{"kind":"blind"}"#).unwrap(), Asked::Blind));
    }
}
