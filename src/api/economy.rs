//! The economy, as the browser asks for it: the light and research a person
//! has to spend, what there is to buy, and buying it.
//!
//! Everything here needs a session, like the rest of a person's progress. See
//! `crate::economy` for what the economy is and ADR 0035 for why.

use axum::extract::State;
use axum::http::HeaderMap;
use axum::response::{IntoResponse, Response};
use axum::{Json, Router, routing::get, routing::post};
use serde::{Deserialize, Serialize};

use super::refusal::Refusal;
use super::scrobbling::signed_in;
use crate::app::AppState;
use crate::economy::{self, Account, Currency, Economy, Item};

pub fn routes() -> Router<AppState> {
    Router::new().route("/api/me/economy", get(show)).route("/api/me/economy/purchases", post(buy))
}

/// The two accounts and the catalogue, with what each item does to the ship
/// and the instruments now.
#[derive(Serialize)]
struct EconomyView {
    light: AccountView,
    research: AccountView,
    items: Vec<ItemView>,
    /// What the purchases come to, so the interface never works it out on its
    /// own: the routes the drive reaches, and the contracts a day's board holds.
    reach: i64,
    contracts_per_day: i16,
}

#[derive(Serialize)]
struct AccountView {
    earned: i64,
    spent: i64,
    balance: i64,
}

impl From<Account> for AccountView {
    fn from(account: Account) -> Self {
        Self {
            earned: account.earned,
            spent: account.spent,
            balance: account.balance(),
        }
    }
}

#[derive(Serialize)]
struct ItemView {
    item: Item,
    currency: Currency,
    price: i32,
    /// The item to buy first, or `null`.
    requires: Option<Item>,
    owned: bool,
}

impl From<Economy> for EconomyView {
    fn from(economy: Economy) -> Self {
        Self {
            light: economy.light.into(),
            research: economy.research.into(),
            items: Item::ALL
                .into_iter()
                .map(|item| ItemView {
                    item,
                    currency: item.currency(),
                    price: item.price(),
                    requires: item.requires(),
                    owned: economy.owned.has(item),
                })
                .collect(),
            reach: economy.owned.reach(),
            contracts_per_day: economy.owned.contracts_per_day(),
        }
    }
}

async fn show(State(state): State<AppState>, headers: HeaderMap) -> Response {
    let user = match signed_in(&state.pool, &headers).await {
        Ok(user) => user,
        Err(refused) => return refused.into_response(),
    };
    let read = match state.pool.acquire().await {
        Ok(mut conn) => economy::economy(&mut conn, user).await,
        Err(error) => Err(error),
    };
    match read {
        Ok(Some(economy)) => Json(EconomyView::from(economy)).into_response(),
        Ok(None) => Refusal::NoShip.into_response(),
        Err(error) => {
            tracing::error!(%error, "failed to read an economy");
            Refusal::EconomyUnreadable.into_response()
        }
    }
}

/// What to buy.
#[derive(Deserialize)]
struct Asked {
    item: String,
}

async fn buy(State(state): State<AppState>, headers: HeaderMap, Json(asked): Json<Asked>) -> Response {
    let user = match signed_in(&state.pool, &headers).await {
        Ok(user) => user,
        Err(refused) => return refused.into_response(),
    };
    let Some(item) = Item::parse(&asked.item) else {
        return Refusal::MalformedRequest.into_response();
    };
    let bought = match state.pool.acquire().await {
        Ok(mut conn) => economy::buy(&mut conn, user, item).await,
        Err(error) => Err(error),
    };
    match bought {
        Ok(Ok(economy)) => Json(EconomyView::from(economy)).into_response(),
        Ok(Err(declined)) => Refusal::from(declined).into_response(),
        Err(error) => {
            tracing::error!(%error, "failed to buy an item");
            Refusal::PurchaseNotMade.into_response()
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
    async fn an_economy_is_nobody_elses_to_read_or_spend() {
        // No session cookie: answered before the database is ever asked, which
        // the dead pool proves.
        assert_eq!(status("GET", "/api/me/economy", "").await, StatusCode::UNAUTHORIZED);
        assert_eq!(
            status("POST", "/api/me/economy/purchases", r#"{"item":"scanner"}"#).await,
            StatusCode::UNAUTHORIZED
        );
    }

    #[tokio::test]
    async fn a_purchase_names_what_it_buys() {
        for body in [r"{}", r#"{"item":7}"#] {
            assert!(status("POST", "/api/me/economy/purchases", body).await.is_client_error(), "{body}");
        }
    }

    #[test]
    fn every_item_is_named_on_the_wire_as_in_the_log() {
        // The JSON name and the key the log of purchases and the schema use
        // are one name: a renamed variant must not leave the two apart.
        for item in Item::ALL {
            assert_eq!(serde_json::to_value(item).unwrap(), serde_json::Value::from(item.key()));
            assert_eq!(Item::parse(item.key()), Some(item));
        }
        assert_eq!(Item::parse("warp_drive"), None);
    }
}
