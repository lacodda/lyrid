//! Accounts, sessions and the profile behind them.
//!
//! What an account is for, at this version: it remembers the mode you chose,
//! where you left the sky, how you like your marked star drawn and -- if you
//! say -- the year you were born; what your listening has opened and gathered
//! (`api::scrobbling` and `api::fog`, with their own tables); and whether you
//! asked for the weekly letter (`api::letter`). A journal arrives with the game
//! and brings its own. What is settled here is the shape everything after it
//! hangs from.
//!
//! Two rules in this module are product rules rather than implementation
//! detail, and both are enforced on the server:
//!
//! - **The mode is chosen once and never changes** (Vision, principle 5).
//!   A profile starts with none. One route writes it, only over nothing, and a
//!   trigger on the column refuses to change a mode that has been chosen: a
//!   rule the client alone enforces is a rule until the first `curl`.
//! - **Everything an account holds can be taken back or destroyed.** The
//!   charter is not a page of prose with an email address at the bottom: the
//!   export and the deletion are routes, they are one press each, and the
//!   deletion is immediate and total rather than a flag on a row.
//! - **Anonymous browsing keeps working.** The sky, the card and the search
//!   never ask who is asking. An account adds memory; it does not become the
//!   price of admission (S4, and the reason the public preview is a version
//!   of its own).

use axum::extract::State;
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::{Json, Router, routing::get, routing::post, routing::put};
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use time::OffsetDateTime;
use time::format_description::well_known::Rfc3339;

use super::refusal::Refusal;
use crate::app::AppState;
use crate::auth;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/auth/register", post(register))
        .route("/api/auth/login", post(login))
        .route("/api/auth/logout", post(logout))
        .route("/api/auth/confirm", post(confirm))
        .route("/api/auth/confirm/resend", post(resend_confirmation))
        .route("/api/auth/forgot", post(forgot_password))
        .route("/api/auth/reset", post(reset_password))
        .route("/api/me", get(me).patch(update_profile).delete(delete_account))
        .route("/api/me/mode", put(choose_mode))
        .route("/api/me/export", get(export_account))
}

/// What a client sends to create an account.
///
/// No mode: that is asked on the screen after this one, the same screen a
/// profile from before the fog is asked on, so leaving the field out of the
/// struct leaves one way to arrive at a mode.
#[derive(Deserialize)]
struct Registration {
    email: String,
    password: String,
}

#[derive(Deserialize)]
struct Login {
    email: String,
    password: String,
}

/// The parts of a profile a client may change afterwards.
///
/// Every field is optional and only the present ones are written, so a client
/// saving a camera position does not have to send back a marker it never
/// touched. `mode` is absent from this struct on purpose: it is chosen once on
/// a route of its own and never edited, and leaving it out is what makes that
/// true rather than a comment saying so.
#[derive(Deserialize)]
struct ProfileUpdate {
    halo_shape: Option<String>,
    halo_colour: Option<String>,
    camera: Option<Camera>,
    /// The year of birth: absent leaves it, `null` forgets it, a year sets it.
    #[serde(default, deserialize_with = "present")]
    #[allow(
        clippy::option_option,
        reason = "absent, null and a year are three different requests, and serde reads them as these three"
    )]
    born: Option<Option<i16>>,
}

/// A field that is there, even as `null`, as opposed to one left out: the
/// difference between "forget my birth year" and "I did not mention it".
fn present<'de, D: serde::Deserializer<'de>, T: Deserialize<'de>>(deserializer: D) -> Result<Option<T>, D::Error> {
    T::deserialize(deserializer).map(Some)
}

/// The earliest year of birth the profile takes; the column's own floor.
const BORN_FROM: i16 = 1900;

/// Where the sky was left, and in which frame it means anything.
///
/// The frame travels with the coordinates because a sky drawn fresh moves
/// every star (see migration 0020): restoring a camera into another frame
/// would open the map on empty space that used to be somewhere. A sky laid
/// out from the edition before keeps the frame, and with it the camera.
#[derive(Serialize, Deserialize, Clone, Copy)]
struct Camera {
    x: f32,
    y: f32,
    scale: f32,
}

/// Who is logged in, and what they have asked to be remembered.
#[derive(Serialize)]
struct Me {
    id: i32,
    email: String,
    /// `null` until the choice is made, which is what asks for it.
    mode: Option<String>,
    /// The edition of the canon this person's progress has been carried into.
    canon_edition: Option<i16>,
    /// The MusicBrainz id of the star the expedition set out from: `null`
    /// until it has, which is what asks for it in the exploration mode.
    home_port: Option<uuid::Uuid>,
    halo_shape: Option<String>,
    halo_colour: Option<String>,
    /// Absent when there is nothing saved, or when what is saved belongs to a
    /// frame the sky is no longer drawn in.
    camera: Option<Camera>,
    /// Whether the address has been confirmed.
    ///
    /// Shown rather than enforced: an unconfirmed account works in every way
    /// except being able to reset its password or receive the weekly letter,
    /// and the interface says so where that matters instead of barring the
    /// door.
    email_confirmed: bool,
    /// The year of birth, if given: what the stars of one's youth are
    /// counted from.
    born: Option<i16>,
    /// The weekly letter, if asked for.
    letter: Option<Letter>,
    /// Whether this account may read the stand's admin page: what lets the
    /// interface show the way in to the people who run the stand and to
    /// nobody else. Granted only from the server's command line (`admin.rs`);
    /// the page itself still asks the server, so the flag opens no door.
    admin: bool,
}

/// The weekly letter as an account sees it.
#[derive(Serialize)]
struct Letter {
    language: String,
}

/// A session that has been checked against the database.
pub(crate) struct Session {
    pub(crate) user_id: i32,
}

/// Reads the session cookie and confirms it is a live session.
///
/// Expiry is checked in the query rather than in Rust: the database owns
/// `now()`, and a server whose clock has drifted should not be the thing
/// deciding whether a session is still valid.
pub(crate) async fn current_session(pool: &PgPool, headers: &HeaderMap) -> sqlx::Result<Option<Session>> {
    let Some(token) = headers
        .get(header::COOKIE)
        .and_then(|value| value.to_str().ok())
        .and_then(auth::token_from_cookies)
    else {
        return Ok(None);
    };

    let row = sqlx::query_as::<_, (i32,)>("SELECT user_id FROM user_session WHERE token = $1 AND expires_at > now()")
        .bind(token)
        .fetch_optional(pool)
        .await?;

    Ok(row.map(|(user_id,)| Session { user_id }))
}

/// Opens a session for a user and returns the cookie that carries it.
async fn start_session(pool: &PgPool, user_id: i32, secure: bool) -> sqlx::Result<String> {
    let token = auth::session_token();
    sqlx::query("INSERT INTO user_session (token, user_id, expires_at) VALUES ($1, $2, now() + ($3 || ' days')::interval)")
        .bind(&token)
        .bind(user_id)
        .bind(auth::SESSION_DAYS.to_string())
        .execute(pool)
        .await?;
    Ok(auth::set_cookie(&token, secure))
}

async fn register(State(state): State<AppState>, Json(body): Json<Registration>) -> Response {
    let email = auth::normalise_email(&body.email);
    if let Err(unfit) = auth::check_credentials(&email, &body.password) {
        return Refusal::from(unfit).into_response();
    }

    let Ok(hash) = auth::hash_password(&body.password) else {
        return Refusal::AccountNotCreated.into_response();
    };

    match create_account(&state.pool, &email, &hash, state.secure_cookie).await {
        Ok(Some((me, cookie, token))) => {
            // Sent after the transaction has committed, and its failure does
            // not undo the account. A letter that could not be sent is a
            // letter to send again -- there is a button for it -- while an
            // account rolled back because of a mail server leaves someone
            // who typed a password correctly with nothing at all.
            let link = format!("{}/confirm?token={token}", state.public_url);
            let (subject, letter) = crate::mail::confirmation(&link);
            if let Err(error) = state.mailer.send(&email, subject, &letter).await {
                tracing::error!(%error, "the confirmation letter could not be sent");
            }
            ([(header::SET_COOKIE, cookie)], Json(me)).into_response()
        }
        // The address is taken. Said plainly: registration is where a service
        // tells you this anyway -- an account you cannot create and cannot be
        // told why is a dead end, and the address is already discoverable by
        // trying to register with it.
        Ok(None) => Refusal::EmailTaken.into_response(),
        Err(error) => {
            tracing::error!(%error, "failed to create an account");
            Refusal::AccountNotCreated.into_response()
        }
    }
}

/// Creates the account, its profile, its first session and its confirmation
/// token in one transaction.
///
/// One transaction because an account without a profile has nowhere to keep
/// anything. The confirmation token joins it for the same reason: an account whose token
/// insert failed is an account that can never be confirmed and can never be
/// told why.
///
/// Returns the confirmation token so the caller can put it in a letter --
/// *after* the commit. Sending inside the transaction would hold a database
/// transaction open across a network round trip to a mail server, which is
/// how one slow SMTP host becomes a connection pool with nothing left in it.
async fn create_account(pool: &PgPool, email: &str, hash: &str, secure: bool) -> sqlx::Result<Option<(Me, String, String)>> {
    let mut tx = pool.begin().await?;

    // ON CONFLICT rather than a prior SELECT: two registrations of the same
    // address racing each other both pass a check-then-insert, and the second
    // one dies on the constraint. This asks the constraint directly.
    let inserted = sqlx::query_as::<_, (i32,)>("INSERT INTO app_user (email, password_hash) VALUES ($1, $2) ON CONFLICT (email) DO NOTHING RETURNING id")
        .bind(email)
        .bind(hash)
        .fetch_optional(&mut *tx)
        .await?;

    let Some((user_id,)) = inserted else {
        return Ok(None);
    };

    // No mode: it is chosen on the next screen. Someone new has no progress
    // to carry, so they start in the edition on show; marked here rather than
    // left for the next carry, which would otherwise read them for nothing.
    let canon_edition: Option<i16> =
        sqlx::query_scalar("INSERT INTO user_profile (user_id, canon_edition) VALUES ($1, (SELECT max(id) FROM canon_edition)) RETURNING canon_edition")
            .bind(user_id)
            .fetch_one(&mut *tx)
            .await?;

    let session = auth::session_token();
    sqlx::query("INSERT INTO user_session (token, user_id, expires_at) VALUES ($1, $2, now() + ($3 || ' days')::interval)")
        .bind(&session)
        .bind(user_id)
        .bind(auth::SESSION_DAYS.to_string())
        .execute(&mut *tx)
        .await?;

    let confirmation = auth::link_token();
    sqlx::query(
        "INSERT INTO user_token (token, user_id, purpose, expires_at)
         VALUES ($1, $2, 'confirm', now() + ($3 || ' hours')::interval)",
    )
    .bind(&confirmation)
    .bind(user_id)
    .bind(auth::CONFIRM_HOURS.to_string())
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;

    let me = Me {
        id: user_id,
        email: email.to_string(),
        mode: None,
        canon_edition,
        home_port: None,
        halo_shape: None,
        halo_colour: None,
        camera: None,
        email_confirmed: false,
        born: None,
        letter: None,
        // Only the command line makes an admin, and never of an account
        // still being created.
        admin: false,
    };
    Ok(Some((me, auth::set_cookie(&session, secure), confirmation)))
}

async fn login(State(state): State<AppState>, Json(body): Json<Login>) -> Response {
    let email = auth::normalise_email(&body.email);

    let found = sqlx::query_as::<_, (i32, String)>("SELECT id, password_hash FROM app_user WHERE email = $1")
        .bind(&email)
        .fetch_optional(&state.pool)
        .await;

    let found = match found {
        Ok(found) => found,
        Err(error) => {
            tracing::error!(%error, "failed to read an account");
            return Refusal::AccountUnreadable.into_response();
        }
    };

    // One answer for "no such address" and "wrong password": telling them
    // apart turns the login form into a way of asking whether someone has an
    // account here, which is a fact about a person and not ours to publish.
    let Some((user_id, hash)) = found else {
        return Refusal::CredentialsWrong.into_response();
    };
    if !auth::verify_password(&body.password, &hash) {
        return Refusal::CredentialsWrong.into_response();
    }

    let cookie = match start_session(&state.pool, user_id, state.secure_cookie).await {
        Ok(cookie) => cookie,
        Err(error) => {
            tracing::error!(%error, "failed to open a session");
            return Refusal::SessionNotOpened.into_response();
        }
    };

    match load_me(&state.pool, user_id).await {
        Ok(Some(me)) => ([(header::SET_COOKIE, cookie)], Json(me)).into_response(),
        Ok(None) => Refusal::ProfileUnreadable.into_response(),
        Err(error) => {
            tracing::error!(%error, "failed to read a profile");
            Refusal::ProfileUnreadable.into_response()
        }
    }
}

/// Ends the session, and says so even when there was none.
///
/// The token is deleted rather than left to expire: a session the user has
/// ended must stop working immediately, which is the whole reason sessions
/// live in the database instead of in a signed cookie.
async fn logout(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if let Some(token) = headers
        .get(header::COOKIE)
        .and_then(|value| value.to_str().ok())
        .and_then(auth::token_from_cookies)
        && let Err(error) = sqlx::query("DELETE FROM user_session WHERE token = $1").bind(token).execute(&state.pool).await
    {
        tracing::error!(%error, "failed to end a session");
        return Refusal::SessionNotEnded.into_response();
    }

    // The cookie is cleared either way. A browser holding a token this server
    // has never heard of should still be told to drop it.
    (
        [(header::SET_COOKIE, auth::clear_cookie(state.secure_cookie))],
        Json(serde_json::json!({ "status": "signed out" })),
    )
        .into_response()
}

#[derive(Deserialize)]
struct ModeChoice {
    mode: crate::fog::Mode,
}

/// Chooses the mode, the one time it can be chosen.
///
/// Answered with the profile, so the interface moves on from what the server
/// actually holds. A second choice is refused rather than ignored: someone who
/// thinks they have changed their mode should hear that they have not.
async fn choose_mode(State(state): State<AppState>, headers: HeaderMap, Json(body): Json<ModeChoice>) -> Response {
    let session = match current_session(&state.pool, &headers).await {
        Ok(Some(session)) => session,
        Ok(None) => return Refusal::NotSignedIn.into_response(),
        Err(error) => {
            tracing::error!(%error, "failed to read a session");
            return Refusal::SessionUnreadable.into_response();
        }
    };

    let chosen = match state.pool.acquire().await {
        Ok(mut conn) => crate::fog::choose_mode(&mut conn, session.user_id, body.mode).await,
        Err(error) => Err(error),
    };
    match chosen {
        Ok(true) => match load_me(&state.pool, session.user_id).await {
            Ok(Some(me)) => Json(me).into_response(),
            Ok(None) => Refusal::NotSignedIn.into_response(),
            Err(error) => {
                tracing::error!(%error, "failed to read a profile");
                Refusal::ProfileUnreadable.into_response()
            }
        },
        Ok(false) => Refusal::ModeChosen.into_response(),
        Err(error) => {
            tracing::error!(%error, "failed to choose a mode");
            Refusal::ModeNotChosen.into_response()
        }
    }
}

async fn me(State(state): State<AppState>, headers: HeaderMap) -> Response {
    let session = match current_session(&state.pool, &headers).await {
        Ok(Some(session)) => session,
        Ok(None) => return Refusal::NotSignedIn.into_response(),
        Err(error) => {
            tracing::error!(%error, "failed to read a session");
            return Refusal::SessionUnreadable.into_response();
        }
    };

    match load_me(&state.pool, session.user_id).await {
        Ok(Some(me)) => (StatusCode::OK, Json(me)).into_response(),
        // A live session whose account is gone: treat it as signed out rather
        // than as a server fault.
        Ok(None) => Refusal::NotSignedIn.into_response(),
        Err(error) => {
            tracing::error!(%error, "failed to read a profile");
            Refusal::ProfileUnreadable.into_response()
        }
    }
}

async fn load_me(pool: &PgPool, user_id: i32) -> sqlx::Result<Option<Me>> {
    // The camera is dropped unless it was saved in the frame the sky is drawn
    // in now. Coordinates from another frame are not stale, they are
    // meaningless: the same numbers point at a different star.
    //
    // Dropped by the query rather than by a second one: the profile itself
    // must come back either way, and a WHERE clause on the layout would hide
    // the whole account behind a camera it no longer needs.
    let Some((id, email, mode, canon_edition, home_port, halo_shape, halo_colour, x, y, scale, confirmed, born, letter, admin)) = sqlx::query_as::<_, MeRow>(
        "SELECT u.id, u.email, p.mode, p.canon_edition, p.home_port, p.halo_shape, p.halo_colour,
                    CASE WHEN current.keep THEN p.camera_x END,
                    CASE WHEN current.keep THEN p.camera_y END,
                    CASE WHEN current.keep THEN p.camera_scale END,
                    u.email_confirmed_at IS NOT NULL,
                    p.born,
                    w.language,
                    u.admin
             FROM app_user u
             JOIN user_profile p ON p.user_id = u.id
             LEFT JOIN weekly_letter w ON w.user_id = u.id
             CROSS JOIN LATERAL (
                 -- Both sides must be a real frame. `IS NOT DISTINCT FROM`
                 -- would call NULL = NULL a match, so a camera with no frame
                 -- would come back as valid in a database that has no layout
                 -- at all -- which is exactly the state a fresh stand is in
                 -- before the sky is built.
                 SELECT p.camera_frame IS NOT NULL
                    AND p.camera_frame = (SELECT frame FROM sky_layout ORDER BY created_at DESC LIMIT 1) AS keep
             ) AS current
             WHERE u.id = $1",
    )
    .bind(user_id)
    .fetch_optional(pool)
    .await?
    else {
        return Ok(None);
    };

    let camera = match (x, y, scale) {
        (Some(x), Some(y), Some(scale)) => Some(Camera { x, y, scale }),
        // A partly saved camera is no camera: two of three coordinates would
        // put the view somewhere nobody chose.
        _ => None,
    };

    Ok(Some(Me {
        id,
        email,
        mode,
        canon_edition,
        home_port,
        halo_shape,
        halo_colour,
        camera,
        email_confirmed: confirmed,
        born,
        letter: letter.map(|language| Letter { language }),
        admin,
    }))
}

type MeRow = (
    i32,
    String,
    Option<String>,
    Option<i16>,
    Option<uuid::Uuid>,
    Option<String>,
    Option<String>,
    Option<f32>,
    Option<f32>,
    Option<f32>,
    bool,
    Option<i16>,
    Option<String>,
    bool,
);

/// Saves what the client asks to be remembered.
///
/// Absent fields are left alone rather than cleared: a client saving a camera
/// position has not asked to forget the marker.
async fn update_profile(State(state): State<AppState>, headers: HeaderMap, Json(body): Json<ProfileUpdate>) -> Response {
    let session = match current_session(&state.pool, &headers).await {
        Ok(Some(session)) => session,
        Ok(None) => return Refusal::NotSignedIn.into_response(),
        Err(error) => {
            tracing::error!(%error, "failed to read a session");
            return Refusal::SessionUnreadable.into_response();
        }
    };

    if let Some(shape) = &body.halo_shape
        && shape.len() > 32
    {
        return Refusal::HaloShapeUnknown.into_response();
    }
    if let Some(colour) = &body.halo_colour
        && colour.len() > 32
    {
        return Refusal::HaloColourUnknown.into_response();
    }
    if let Some(camera) = body.camera
        && !(camera.x.is_finite() && camera.y.is_finite() && camera.scale.is_finite() && camera.scale > 0.0)
    {
        // A non-finite coordinate is not a position, and Postgres would take
        // NaN happily -- leaving a profile that opens the sky nowhere.
        return Refusal::CameraOffMap.into_response();
    }
    if let Some(Some(born)) = body.born
        && !(BORN_FROM..=current_year()).contains(&born)
    {
        return Refusal::BornOutOfRange.into_response();
    }

    match save_profile(&state.pool, session.user_id, &body).await {
        Ok(()) => match load_me(&state.pool, session.user_id).await {
            Ok(Some(me)) => (StatusCode::OK, Json(me)).into_response(),
            Ok(None) => Refusal::NotSignedIn.into_response(),
            Err(error) => {
                tracing::error!(%error, "failed to read a profile");
                Refusal::ProfileUnreadable.into_response()
            }
        },
        Err(error) => {
            tracing::error!(%error, "failed to save a profile");
            Refusal::ProfileNotSaved.into_response()
        }
    }
}

/// A one-time token, as it arrives back from a link in a letter.
#[derive(Deserialize)]
struct TokenBody {
    token: String,
}

/// An address, for the forms that only have one.
#[derive(Deserialize)]
struct EmailBody {
    email: String,
}

/// A new password, and the token that earns the right to set it.
#[derive(Deserialize)]
struct ResetBody {
    token: String,
    password: String,
}

/// Spends a one-time token and says which account it belonged to.
///
/// The whole check is one statement on purpose. A read followed by a write
/// lets two clicks of the same link both pass the read, and "the link works
/// once" becomes "the link works once, usually". `used_at IS NULL` inside the
/// UPDATE makes the database decide, and it can only decide once.
async fn spend_token(pool: &PgPool, token: &str, purpose: &str) -> sqlx::Result<Option<i32>> {
    let row = sqlx::query_as::<_, (i32,)>(
        "UPDATE user_token SET used_at = now()
         WHERE token = $1 AND purpose = $2 AND used_at IS NULL AND expires_at > now()
         RETURNING user_id",
    )
    .bind(token)
    .bind(purpose)
    .fetch_optional(pool)
    .await?;
    Ok(row.map(|(user_id,)| user_id))
}

/// Issues a fresh token, retiring the account's older ones of the same kind.
///
/// Retiring the old ones is what makes "ask again" mean something: two live
/// reset links for one account is two ways in, and the one the person did not
/// ask for is the one still sitting in an old letter.
async fn issue_token(pool: &PgPool, user_id: i32, purpose: &str, hours: i64) -> sqlx::Result<String> {
    let mut tx = pool.begin().await?;

    sqlx::query("UPDATE user_token SET used_at = now() WHERE user_id = $1 AND purpose = $2 AND used_at IS NULL")
        .bind(user_id)
        .bind(purpose)
        .execute(&mut *tx)
        .await?;

    let token = auth::link_token();
    sqlx::query(
        "INSERT INTO user_token (token, user_id, purpose, expires_at)
         VALUES ($1, $2, $3, now() + ($4 || ' hours')::interval)",
    )
    .bind(&token)
    .bind(user_id)
    .bind(purpose)
    .bind(hours.to_string())
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok(token)
}

/// Confirms an address from the link in the letter.
async fn confirm(State(state): State<AppState>, Json(body): Json<TokenBody>) -> Response {
    let spent = match spend_token(&state.pool, &body.token, "confirm").await {
        Ok(spent) => spent,
        Err(error) => {
            tracing::error!(%error, "failed to spend a confirmation token");
            return Refusal::LinkUnchecked.into_response();
        }
    };

    let Some(user_id) = spent else {
        // One answer for expired, already used and never existed. They are
        // different facts, and none of them is the visitor's business: a link
        // that says "this token was already used" is a link that confirms a
        // guess.
        return Refusal::TokenInvalid.into_response();
    };

    // Written unconditionally rather than only when NULL: confirming an
    // already-confirmed address is not an error worth a branch, and the token
    // was already spent above.
    if let Err(error) = sqlx::query("UPDATE app_user SET email_confirmed_at = now() WHERE id = $1 AND email_confirmed_at IS NULL")
        .bind(user_id)
        .execute(&state.pool)
        .await
    {
        tracing::error!(%error, "failed to confirm an address");
        return Refusal::AddressNotConfirmed.into_response();
    }

    (StatusCode::OK, Json(serde_json::json!({ "status": "confirmed" }))).into_response()
}

/// Sends the confirmation letter again, to whoever is signed in.
///
/// Behind the session rather than behind an address in a form: the address is
/// already known, and a form taking one would let anyone post letters to
/// anyone from this server.
async fn resend_confirmation(State(state): State<AppState>, headers: HeaderMap) -> Response {
    let session = match current_session(&state.pool, &headers).await {
        Ok(Some(session)) => session,
        Ok(None) => return Refusal::NotSignedIn.into_response(),
        Err(error) => {
            tracing::error!(%error, "failed to read a session");
            return Refusal::SessionUnreadable.into_response();
        }
    };

    let account = sqlx::query_as::<_, (String, bool)>("SELECT email, email_confirmed_at IS NOT NULL FROM app_user WHERE id = $1")
        .bind(session.user_id)
        .fetch_optional(&state.pool)
        .await;

    let (email, already_confirmed) = match account {
        Ok(Some(account)) => account,
        Ok(None) => return Refusal::NotSignedIn.into_response(),
        Err(error) => {
            tracing::error!(%error, "failed to read an account");
            return Refusal::AccountUnreadable.into_response();
        }
    };

    if already_confirmed {
        return (StatusCode::OK, Json(serde_json::json!({ "status": "already confirmed" }))).into_response();
    }

    let token = match issue_token(&state.pool, session.user_id, "confirm", auth::CONFIRM_HOURS).await {
        Ok(token) => token,
        Err(error) => {
            tracing::error!(%error, "failed to issue a confirmation token");
            return Refusal::LetterNotSent.into_response();
        }
    };

    let link = format!("{}/confirm?token={token}", state.public_url);
    let (subject, letter) = crate::mail::confirmation(&link);
    if let Err(error) = state.mailer.send(&email, subject, &letter).await {
        // Said out loud here, unlike at registration: this request *is* the
        // letter. Reporting success would leave someone waiting for mail that
        // was never sent.
        tracing::error!(%error, "the confirmation letter could not be sent");
        return Refusal::LetterNotSent.into_response();
    }

    (StatusCode::OK, Json(serde_json::json!({ "status": "sent" }))).into_response()
}

/// Starts a password reset.
///
/// **Answers the same way whether or not the address is known.** The form is
/// open to anyone, so an answer that differed would turn it into a way of
/// asking whether a given person has an account here.
async fn forgot_password(State(state): State<AppState>, Json(body): Json<EmailBody>) -> Response {
    let sent = || (StatusCode::OK, Json(serde_json::json!({ "status": "sent if we know the address" }))).into_response();

    let email = auth::normalise_email(&body.email);
    if !auth::looks_like_email(&email) {
        return sent();
    }

    // Only a confirmed address gets a reset letter. An unconfirmed one was
    // never proved to belong to whoever typed it, and mailing a way into an
    // account to an address nobody verified is the hole confirmation exists to
    // close.
    let found = sqlx::query_as::<_, (i32,)>("SELECT id FROM app_user WHERE email = $1 AND email_confirmed_at IS NOT NULL")
        .bind(&email)
        .fetch_optional(&state.pool)
        .await;

    let found = match found {
        Ok(found) => found,
        Err(error) => {
            tracing::error!(%error, "failed to read an account for a reset");
            return Refusal::RequestFailed.into_response();
        }
    };

    let Some((user_id,)) = found else {
        return sent();
    };

    match issue_token(&state.pool, user_id, "reset", auth::RESET_HOURS).await {
        Ok(token) => {
            let link = format!("{}/reset?token={token}", state.public_url);
            let (subject, letter) = crate::mail::reset(&link);
            if let Err(error) = state.mailer.send(&email, subject, &letter).await {
                // Logged, not reported: the answer cannot depend on whether
                // the address exists, and "we could not send it" is an answer
                // only an existing address could get.
                tracing::error!(%error, "the reset letter could not be sent");
            }
        }
        Err(error) => tracing::error!(%error, "failed to issue a reset token"),
    }

    sent()
}

/// Finishes a password reset: sets the new password and ends every session.
async fn reset_password(State(state): State<AppState>, Json(body): Json<ResetBody>) -> Response {
    // The password is checked before the token is spent. A token burnt on a
    // password the server was going to refuse anyway leaves the person with a
    // dead link and a typo.
    if let Err(unfit) = auth::check_password(&body.password) {
        return Refusal::from(unfit).into_response();
    }

    let Ok(hash) = auth::hash_password(&body.password) else {
        return Refusal::PasswordNotChanged.into_response();
    };

    let spent = match spend_token(&state.pool, &body.token, "reset").await {
        Ok(spent) => spent,
        Err(error) => {
            tracing::error!(%error, "failed to spend a reset token");
            return Refusal::LinkUnchecked.into_response();
        }
    };

    let Some(user_id) = spent else {
        return Refusal::TokenInvalid.into_response();
    };

    if let Err(error) = change_password(&state.pool, user_id, &hash).await {
        tracing::error!(%error, "failed to change a password");
        return Refusal::PasswordNotChanged.into_response();
    }

    // The cookie is cleared as well. Whoever is at this browser has just
    // proved they can read the account's mail, but they have not signed in --
    // and the next screen is the login form, which is where a reset should
    // leave someone.
    (
        [(header::SET_COOKIE, auth::clear_cookie(state.secure_cookie))],
        Json(serde_json::json!({ "status": "changed" })),
    )
        .into_response()
}

/// Sets a new password and ends every session the account has open.
///
/// Both, in one transaction. A reset is what someone does when they think
/// their password is known to somebody else, and leaving that somebody else's
/// session alive is answering the wrong half of the problem.
async fn change_password(pool: &PgPool, user_id: i32, hash: &str) -> sqlx::Result<()> {
    let mut tx = pool.begin().await?;
    sqlx::query("UPDATE app_user SET password_hash = $2 WHERE id = $1")
        .bind(user_id)
        .bind(hash)
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM user_session WHERE user_id = $1")
        .bind(user_id)
        .execute(&mut *tx)
        .await?;
    // A reset also retires any other live reset links: asking twice and
    // clicking the older letter should not be a second way in.
    sqlx::query("UPDATE user_token SET used_at = now() WHERE user_id = $1 AND purpose = 'reset' AND used_at IS NULL")
        .bind(user_id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(())
}

/// Everything this service holds about the account, as one JSON document.
///
/// The charter's first promise made answerable: not a description of what is
/// held, but the rows themselves.
///
/// Sessions are listed without their tokens. A token is a live credential, and
/// an export is a file that gets mailed around and left in a downloads folder:
/// handing over working keys to the account is not part of handing over the
/// data about it.
async fn export_account(State(state): State<AppState>, headers: HeaderMap) -> Response {
    let session = match current_session(&state.pool, &headers).await {
        Ok(Some(session)) => session,
        Ok(None) => return Refusal::NotSignedIn.into_response(),
        Err(error) => {
            tracing::error!(%error, "failed to read a session");
            return Refusal::SessionUnreadable.into_response();
        }
    };

    match gather_export(&state.pool, session.user_id).await {
        Ok(Some(document)) => (
            StatusCode::OK,
            // Named so a browser saves it as a file rather than showing it:
            // the point is to hand it over, not to display it.
            [(header::CONTENT_DISPOSITION, "attachment; filename=\"lyrid-account.json\"")],
            Json(document),
        )
            .into_response(),
        Ok(None) => Refusal::NotSignedIn.into_response(),
        Err(error) => {
            tracing::error!(%error, "failed to export an account");
            Refusal::AccountNotExported.into_response()
        }
    }
}

type ProfileRow = (
    Option<String>,
    Option<i16>,
    Option<uuid::Uuid>,
    Option<String>,
    Option<String>,
    Option<f32>,
    Option<f32>,
    Option<f32>,
    Option<String>,
    Option<i16>,
);

type ListenRow = (OffsetDateTime, uuid::Uuid, Vec<uuid::Uuid>, Option<i32>, Option<i32>, Option<i16>, String);

/// A contract as an export lists it: kind, star, label, scene, goal, reward,
/// day, issued and fulfilled.
type ContractRow = (
    String,
    uuid::Uuid,
    i16,
    i16,
    Option<time::Date>,
    Option<i32>,
    Option<i32>,
    OffsetDateTime,
    Option<OffsetDateTime>,
);

/// This year, by the server's clock: the latest year someone can have been
/// born in.
fn current_year() -> i16 {
    i16::try_from(OffsetDateTime::now_utc().year()).unwrap_or(i16::MAX)
}

/// Every listen, as the ledger holds it. This can be long -- it is the whole of
/// what the account has heard, history and files included -- and that is the
/// point: the export is the rows, not a summary of them.
async fn export_listens(pool: &PgPool, user_id: i32) -> sqlx::Result<Vec<serde_json::Value>> {
    let listens = sqlx::query_as::<_, ListenRow>(
        "SELECT listened_at, recording, artist_mbids, seconds, light, minutes, source FROM listen WHERE user_id = $1 ORDER BY listened_at, recording",
    )
    .bind(user_id)
    .fetch_all(pool)
    .await?;
    Ok(listens
        .into_iter()
        .map(|(listened_at, recording, artists, seconds, light, minutes, source)| {
            serde_json::json!({
                "listened_at": stamp(listened_at),
                "source": source,
                "recording": recording,
                "artist_mbids": artists,
                "seconds": seconds,
                "light": light,
                "minutes": minutes,
            })
        })
        .collect())
}

/// The channels an account reported as silent, as an export lists them.
async fn export_silence(pool: &PgPool, user_id: i32) -> sqlx::Result<Vec<serde_json::Value>> {
    let reported =
        sqlx::query_as::<_, (String, time::Date)>("SELECT channel, reported_on FROM channel_silence WHERE user_id = $1 ORDER BY reported_on, channel")
            .bind(user_id)
            .fetch_all(pool)
            .await?;
    Ok(reported
        .into_iter()
        .map(|(channel, reported_on)| serde_json::json!({ "channel": channel, "reported_on": reported_on.to_string() }))
        .collect())
}

async fn gather_export(pool: &PgPool, user_id: i32) -> sqlx::Result<Option<serde_json::Value>> {
    let account = sqlx::query_as::<_, (i32, String, Option<OffsetDateTime>, OffsetDateTime, bool)>(
        "SELECT id, email, email_confirmed_at, created_at, admin FROM app_user WHERE id = $1",
    )
    .bind(user_id)
    .fetch_optional(pool)
    .await?;

    let Some((id, email, confirmed_at, created_at, admin)) = account else {
        return Ok(None);
    };

    let profile = sqlx::query_as::<_, ProfileRow>(
        "SELECT p.mode, p.canon_edition, p.home_port, p.halo_shape, p.halo_colour, p.camera_x, p.camera_y, p.camera_scale, p.camera_frame, p.born
         FROM user_profile p
         WHERE p.user_id = $1",
    )
    .bind(user_id)
    .fetch_optional(pool)
    .await?;

    let sessions =
        sqlx::query_as::<_, (OffsetDateTime, OffsetDateTime)>("SELECT created_at, expires_at FROM user_session WHERE user_id = $1 ORDER BY created_at")
            .bind(user_id)
            .fetch_all(pool)
            .await?;

    let listenbrainz = sqlx::query_as::<_, (String, OffsetDateTime, Option<OffsetDateTime>, Option<OffsetDateTime>)>(
        "SELECT name, linked_at, read_at, history_from FROM listenbrainz_link WHERE user_id = $1",
    )
    .bind(user_id)
    .fetch_optional(pool)
    .await?;

    // Without its token: the token stops the letter, and an export is a file
    // that travels.
    let letter = sqlx::query_as::<_, (String, OffsetDateTime)>("SELECT language, subscribed_at FROM weekly_letter WHERE user_id = $1")
        .bind(user_id)
        .fetch_optional(pool)
        .await?;

    let listens = export_listens(pool, user_id).await?;
    let (openings, contracts) = export_progress(pool, user_id).await?;
    let flights = export_flights(pool, user_id).await?;
    let purchases = export_purchases(pool, user_id).await?;
    let (looks, probes) = export_far(pool, user_id).await?;
    let silent_channels = export_silence(pool, user_id).await?;

    Ok(Some(serde_json::json!({
        "exported_at": stamp(OffsetDateTime::now_utc()),
        "note": "Everything lyrid holds about this account. The sky itself is built from public data and belongs to nobody.",
        "account": {
            "id": id,
            "email": email,
            "email_confirmed_at": confirmed_at.map(stamp),
            "created_at": stamp(created_at),
            "admin": admin,
        },
        "profile": profile.map(|(mode, canon_edition, home_port, halo_shape, halo_colour, x, y, scale, frame, born)| serde_json::json!({
            "mode": mode,
            "canon_edition": canon_edition,
            "home_port": home_port,
            "halo_shape": halo_shape,
            "halo_colour": halo_colour,
            "born": born,
            "camera": match (x, y, scale) {
                (Some(x), Some(y), Some(scale)) => serde_json::json!({ "x": x, "y": y, "scale": scale, "frame": frame }),
                _ => serde_json::Value::Null,
            },
        })),
        "sessions": sessions
            .into_iter()
            .map(|(created, expires)| serde_json::json!({ "created_at": stamp(created), "expires_at": stamp(expires) }))
            .collect::<Vec<_>>(),
        "listenbrainz": listenbrainz.map(|(name, linked_at, read_at, history_from)| serde_json::json!({
            "name": name,
            "linked_at": stamp(linked_at),
            "read_at": read_at.map(stamp),
            "history_from": history_from.map(stamp),
        })),
        "weekly_letter": letter.map(|(language, subscribed_at)| serde_json::json!({
            "language": language,
            "subscribed_at": stamp(subscribed_at),
        })),
        "openings": openings,
        "contracts": contracts,
        "flights": flights,
        "purchases": purchases,
        "looks": looks,
        "probes": probes,
        "silent_channels": silent_channels,
        "listens": listens,
    })))
}

/// What was bought, at the price it was bought at, for an export. The
/// balances are not here because they are not held: they are the listens'
/// light and the contracts' research, less these.
async fn export_purchases(pool: &PgPool, user_id: i32) -> sqlx::Result<serde_json::Value> {
    let purchases = sqlx::query_as::<_, (String, String, i32, OffsetDateTime)>(
        "SELECT item, currency, price, bought_at FROM purchase WHERE user_id = $1 ORDER BY bought_at, item",
    )
    .bind(user_id)
    .fetch_all(pool)
    .await?;
    Ok(serde_json::Value::from(
        purchases
            .into_iter()
            .map(|(item, currency, price, bought_at)| {
                serde_json::json!({
                    "item": item,
                    "currency": currency,
                    "price": price,
                    "bought_at": stamp(bought_at),
                })
            })
            .collect::<Vec<_>>(),
    ))
}

/// What the far instruments keep, for an export: the looks taken through the
/// telescope, and the probes with everything each set out to read. How far a
/// probe has come is not here because it is not held: it is the hours since
/// the launch.
async fn export_far(pool: &PgPool, user_id: i32) -> sqlx::Result<(serde_json::Value, serde_json::Value)> {
    let looks = sqlx::query_as::<_, (uuid::Uuid, i32, OffsetDateTime)>(
        "SELECT star_mbid, price, looked_at FROM telescope_look WHERE user_id = $1 ORDER BY looked_at, id",
    )
    .bind(user_id)
    .fetch_all(pool)
    .await?;
    let probes = sqlx::query_as::<_, (uuid::Uuid, Vec<uuid::Uuid>, OffsetDateTime)>(
        "SELECT star_mbid, reads, launched_at FROM probe WHERE user_id = $1 ORDER BY launched_at, id",
    )
    .bind(user_id)
    .fetch_all(pool)
    .await?;
    let looks = looks
        .into_iter()
        .map(|(star_mbid, price, looked_at)| serde_json::json!({ "star_mbid": star_mbid, "price": price, "looked_at": stamp(looked_at) }))
        .collect::<Vec<_>>();
    let probes = probes
        .into_iter()
        .map(|(star_mbid, reads, launched_at)| serde_json::json!({ "star_mbid": star_mbid, "reads": reads, "launched_at": stamp(launched_at) }))
        .collect::<Vec<_>>();
    Ok((serde_json::Value::from(looks), serde_json::Value::from(probes)))
}

/// The ship's log, for an export. Where the ship stands and what it holds are
/// not here because they are not held: they are this log, and the openings,
/// read.
async fn export_flights(pool: &PgPool, user_id: i32) -> sqlx::Result<serde_json::Value> {
    let flights = sqlx::query_as::<_, (String, String, uuid::Uuid, Option<uuid::Uuid>, i16, OffsetDateTime)>(
        "SELECT kind, outcome, from_mbid, to_mbid, cost, flown_at FROM flight WHERE user_id = $1 ORDER BY flown_at, id",
    )
    .bind(user_id)
    .fetch_all(pool)
    .await?;
    Ok(serde_json::Value::from(
        flights
            .into_iter()
            .map(|(kind, outcome, from, to, cost, flown_at)| {
                serde_json::json!({
                    "kind": kind,
                    "outcome": outcome,
                    "from_mbid": from,
                    "to_mbid": to,
                    "cost": cost,
                    "flown_at": stamp(flown_at),
                })
            })
            .collect::<Vec<_>>(),
    ))
}

/// The game's part of an export: the stars opened here, and the contracts.
async fn export_progress(pool: &PgPool, user_id: i32) -> sqlx::Result<(serde_json::Value, serde_json::Value)> {
    // The stars opened here rather than heard elsewhere; those are the listens.
    let openings = sqlx::query_as::<_, (uuid::Uuid, OffsetDateTime, String)>(
        "SELECT artist_mbid, opened_at, how FROM star_opening WHERE user_id = $1 ORDER BY opened_at, artist_mbid",
    )
    .bind(user_id)
    .fetch_all(pool)
    .await?;

    // The contracts as issued, with the moment each was fulfilled. Progress is
    // not here because it is not held: it is the openings above, counted.
    let contracts = sqlx::query_as::<_, ContractRow>(
        "SELECT kind, star_mbid, goal, reward, day, label_id, scene_qid, issued_at, done_at
         FROM contract WHERE user_id = $1 ORDER BY issued_at, id",
    )
    .bind(user_id)
    .fetch_all(pool)
    .await?;

    let openings = openings
        .into_iter()
        .map(|(mbid, opened_at, how)| {
            serde_json::json!({
                "artist_mbid": mbid,
                "opened_at": stamp(opened_at),
                "how": how,
            })
        })
        .collect::<Vec<_>>();
    let contracts = contracts
        .into_iter()
        .map(|(kind, star_mbid, goal, reward, day, label_id, scene_qid, issued_at, done_at)| {
            serde_json::json!({
                "kind": kind,
                "star_mbid": star_mbid,
                "label_id": label_id,
                "scene_qid": scene_qid,
                "goal": goal,
                "reward": reward,
                "day": day.map(|day| day.to_string()),
                "issued_at": stamp(issued_at),
                "done_at": done_at.map(stamp),
            })
        })
        .collect::<Vec<_>>();
    Ok((serde_json::Value::from(openings), serde_json::Value::from(contracts)))
}

/// A timestamp as RFC 3339, which is what a person's other tools can read.
///
/// A formatting failure falls back to the type's own rendering rather than to
/// null: a moment printed oddly is still the moment, and an export that
/// silently drops a date is worse than one that prints it unusually.
fn stamp(at: OffsetDateTime) -> String {
    at.format(&Rfc3339).unwrap_or_else(|_| at.to_string())
}

/// Destroys the account and everything hanging off it.
///
/// One DELETE, because the schema was built for this: every personal table
/// references `app_user` with `ON DELETE CASCADE` (migrations 0008, 0009,
/// 0013 and 0014), so the row going away takes the profile, the sessions, the
/// tokens, the ListenBrainz link, every listen and the weekly letter with it.
/// Not a flag, not a queue, not a "we will remove it within 30 days" --
/// the charter promises one press, and a promise kept by a background job is
/// a promise the user cannot check.
///
/// The usage counters are untouched and that is correct: they hold no row
/// about this person to delete, which is the property the aggregate shape was
/// chosen for.
async fn delete_account(State(state): State<AppState>, headers: HeaderMap) -> Response {
    let session = match current_session(&state.pool, &headers).await {
        Ok(Some(session)) => session,
        Ok(None) => return Refusal::NotSignedIn.into_response(),
        Err(error) => {
            tracing::error!(%error, "failed to read a session");
            return Refusal::SessionUnreadable.into_response();
        }
    };

    match sqlx::query("DELETE FROM app_user WHERE id = $1")
        .bind(session.user_id)
        .execute(&state.pool)
        .await
    {
        Ok(_) => (
            [(header::SET_COOKIE, auth::clear_cookie(state.secure_cookie))],
            Json(serde_json::json!({ "status": "deleted" })),
        )
            .into_response(),
        Err(error) => {
            tracing::error!(%error, "failed to delete an account");
            Refusal::AccountNotDeleted.into_response()
        }
    }
}

async fn save_profile(pool: &PgPool, user_id: i32, update: &ProfileUpdate) -> sqlx::Result<()> {
    if update.halo_shape.is_some() || update.halo_colour.is_some() {
        sqlx::query(
            "UPDATE user_profile
             SET halo_shape = COALESCE($2, halo_shape), halo_colour = COALESCE($3, halo_colour)
             WHERE user_id = $1",
        )
        .bind(user_id)
        .bind(update.halo_shape.as_deref())
        .bind(update.halo_colour.as_deref())
        .execute(pool)
        .await?;
    }

    if let Some(born) = update.born {
        sqlx::query("UPDATE user_profile SET born = $2 WHERE user_id = $1")
            .bind(user_id)
            .bind(born)
            .execute(pool)
            .await?;
    }

    if let Some(camera) = update.camera {
        // The frame is stamped from the sky as it is now, not taken from the
        // client: a client cannot know which frame it is looking at, and one
        // that claimed to would be claiming something worth lying about.
        sqlx::query(
            "UPDATE user_profile
             SET camera_x = $2, camera_y = $3, camera_scale = $4,
                 camera_frame = (SELECT frame FROM sky_layout ORDER BY created_at DESC LIMIT 1)
             WHERE user_id = $1",
        )
        .bind(user_id)
        .bind(camera.x)
        .bind(camera.y)
        .bind(camera.scale)
        .execute(pool)
        .await?;
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use axum::body::Body;
    use axum::http::Request;
    use http_body_util::BodyExt;
    use sqlx::postgres::PgPoolOptions;
    use tower::ServiceExt;

    use super::*;

    fn dead_pool() -> PgPool {
        PgPoolOptions::new()
            .acquire_timeout(std::time::Duration::from_secs(1))
            .connect_lazy("postgres://nobody:nowhere@127.0.0.1:1/lyrid")
            .expect("lazy pool creation does not touch the network")
    }

    fn app() -> Router {
        routes().with_state(AppState {
            pool: dead_pool(),
            secure_cookie: false,
            public_url: "http://localhost:8080".to_string(),
            mailer: crate::mail::Mailer::Log,
            dial: crate::api::listening::Dial::default(),
            shapes: crate::far::Shapes::default(),
            listenbrainz: crate::scrobbling::Client::new("http://127.0.0.1:1"),
        })
    }

    fn json(body: &serde_json::Value) -> Body {
        Body::from(body.to_string())
    }

    /// The refusal's code and its English phrase.
    async fn refusal_of(response: Response) -> (String, String) {
        let body = response.into_body().collect().await.unwrap().to_bytes();
        let body: serde_json::Value = serde_json::from_slice(&body).unwrap_or(serde_json::Value::Null);
        let field = |name: &str| body.get(name).and_then(|value| value.as_str()).unwrap_or_default().to_string();
        (field("code"), field("error"))
    }

    #[tokio::test]
    async fn a_bad_address_is_refused_before_the_database() {
        // Validation happens first, which is also why this passes with no
        // database behind it.
        let response = app()
            .oneshot(
                Request::post("/api/auth/register")
                    .header("content-type", "application/json")
                    .body(json(&serde_json::json!({"email": "not an address", "password": "a long enough passphrase"})))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
        let (code, phrase) = refusal_of(response).await;
        assert_eq!(code, "email_malformed");
        assert!(phrase.contains("email"), "{phrase}");
    }

    #[tokio::test]
    async fn a_short_password_is_refused_before_the_database() {
        let response = app()
            .oneshot(
                Request::post("/api/auth/register")
                    .header("content-type", "application/json")
                    .body(json(&serde_json::json!({"email": "ada@example.com", "password": "short"})))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
        let (code, phrase) = refusal_of(response).await;
        assert_eq!(code, "password_too_short");
        assert!(phrase.contains("password"), "{phrase}");
    }

    #[test]
    fn a_registration_carrying_a_mode_carries_nothing() {
        // The door does not ask for a mode, and the struct is what makes that
        // true: a client sending one is sending a field nothing reads, and the
        // profile starts with the question still open.
        let registration: Registration =
            serde_json::from_value(serde_json::json!({"email": "ada@example.com", "password": "a long enough passphrase", "mode": "explore"})).unwrap();
        assert_eq!(registration.email, "ada@example.com");
        assert_eq!(registration.password, "a long enough passphrase");
        // And a registration with no mode at all parses just as well, which is
        // what the SPA now sends.
        let plain: Registration = serde_json::from_value(serde_json::json!({"email": "ada@example.com", "password": "a long enough passphrase"})).unwrap();
        assert_eq!(plain.email, registration.email);
    }

    #[test]
    fn a_profile_update_carrying_a_mode_carries_nothing() {
        // The product rule (Vision, principle 5) enforced by shape rather
        // than by a check that could be forgotten: a PATCH asking for a mode
        // parses into an update that has no mode in it, so there is nothing
        // for `save_profile` to write. Adding the field would break this.
        let update: ProfileUpdate = serde_json::from_value(serde_json::json!({"mode": "explore", "halo_shape": "ring"})).unwrap();
        assert_eq!(update.halo_shape.as_deref(), Some("ring"));
        assert!(update.camera.is_none());
        assert!(update.halo_colour.is_none());
    }

    #[tokio::test]
    async fn asking_who_i_am_without_a_cookie_is_unauthorised() {
        // No cookie, so no session -- answered without touching the database,
        // which is what lets this test run without one.
        let response = app().oneshot(Request::get("/api/me").body(Body::empty()).unwrap()).await.unwrap();
        assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
    }

    #[tokio::test]
    async fn a_cookie_that_is_not_ours_is_no_session() {
        let response = app()
            .oneshot(
                Request::get("/api/me")
                    .header(header::COOKIE, "theme=dark; consent=1")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
    }

    #[tokio::test]
    async fn saving_a_profile_without_a_session_is_unauthorised() {
        // The check comes before any write: an anonymous PATCH must not reach
        // a row at all, not merely fail to find one.
        let response = app()
            .oneshot(
                Request::patch("/api/me")
                    .header("content-type", "application/json")
                    .body(json(&serde_json::json!({"halo_shape": "ring"})))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
    }

    #[tokio::test]
    async fn signing_out_clears_the_cookie_even_without_a_session() {
        // A browser holding a token this server never issued should still be
        // told to drop it.
        let response = app().oneshot(Request::post("/api/auth/logout").body(Body::empty()).unwrap()).await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);

        let cookie = response.headers().get(header::SET_COOKIE).unwrap().to_str().unwrap().to_string();
        assert!(cookie.contains("Max-Age=0"), "{cookie}");
        assert!(cookie.contains("HttpOnly"), "{cookie}");
    }

    #[tokio::test]
    async fn a_wrong_login_does_not_reveal_whether_the_address_exists() {
        // Both halves of a failed login are one refusal, so they cannot say
        // different things. The wording is asserted because the whole point
        // is that it names neither half.
        let refused = Refusal::CredentialsWrong.into_response();
        assert_eq!(refused.status(), StatusCode::UNAUTHORIZED);
        assert_eq!(
            refusal_of(refused).await,
            ("credentials_wrong".to_string(), "that address and password do not match an account".to_string())
        );
    }

    #[tokio::test]
    async fn the_profile_says_whether_the_account_runs_the_stand() {
        // What the account panel's way in to the admin page is shown by. Read
        // from the column the command line writes, so granting and revoking
        // show up on the next `/api/me` without anything else to keep in step.
        let _ = dotenvy::dotenv();
        let Ok(url) = std::env::var("LYRID_TEST_DATABASE_URL") else {
            eprintln!("LYRID_TEST_DATABASE_URL is not set; skipping whether the profile names an admin");
            return;
        };
        let pool = PgPoolOptions::new()
            .max_connections(2)
            .connect(&url)
            .await
            .expect("the test database is reachable");
        sqlx::migrate!().run(&pool).await.expect("migrations apply");

        // Committed, because the handler reads through the pool, under an
        // address nobody else has; deleted at the end with its session and
        // profile.
        let email = format!("me-admin-{:016x}@lyrid.test", rand::random::<u64>());
        let token = format!("me-admin-test-{:016x}", rand::random::<u64>());
        let user: i32 = sqlx::query_scalar("INSERT INTO app_user (email, password_hash) VALUES ($1, 'x') RETURNING id")
            .bind(&email)
            .fetch_one(&pool)
            .await
            .unwrap();
        sqlx::query("INSERT INTO user_profile (user_id) VALUES ($1)")
            .bind(user)
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query("INSERT INTO user_session (token, user_id, expires_at) VALUES ($1, $2, now() + interval '1 hour')")
            .bind(&token)
            .bind(user)
            .execute(&pool)
            .await
            .unwrap();

        let ask = || async {
            let app = routes().with_state(AppState {
                pool: pool.clone(),
                secure_cookie: false,
                public_url: "http://localhost:8080".to_string(),
                mailer: crate::mail::Mailer::Log,
                dial: crate::api::listening::Dial::default(),
                shapes: crate::far::Shapes::default(),
                listenbrainz: crate::scrobbling::Client::new("http://127.0.0.1:1"),
            });
            let request = Request::get("/api/me").header(header::COOKIE, format!("{}={token}", auth::COOKIE));
            let response = app.oneshot(request.body(Body::empty()).unwrap()).await.unwrap();
            let status = response.status();
            let body = response.into_body().collect().await.unwrap().to_bytes();
            (status, serde_json::from_slice::<serde_json::Value>(&body).unwrap_or(serde_json::Value::Null))
        };

        let before = ask().await;
        sqlx::query("UPDATE app_user SET admin = true WHERE id = $1")
            .bind(user)
            .execute(&pool)
            .await
            .unwrap();
        let after = ask().await;
        sqlx::query("DELETE FROM app_user WHERE id = $1").bind(user).execute(&pool).await.unwrap();

        assert_eq!(before.0, StatusCode::OK, "{}", before.1);
        assert_eq!(before.1["admin"], false, "an account is not an admin until the command line says so");
        assert_eq!(after.1["admin"], true, "a grant shows on the next read of the profile");
    }

    #[tokio::test]
    async fn asking_who_i_am_without_a_cookie_says_why_by_code() {
        let response = app().oneshot(Request::get("/api/me").body(Body::empty()).unwrap()).await.unwrap();
        assert_eq!(refusal_of(response).await.0, "not_signed_in");
    }
}
