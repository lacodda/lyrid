---
title: Accounts
description: Registration, sessions and the profile — what an account holds, what it deliberately does not, and why the mode cannot be changed.
---

An account adds memory to the sky and takes nothing away from it. The map, the star card and the search never ask who is asking: browsing anonymously is a supported state, not a trial. What signing in buys today is that your mode, your last view and your marker follow you to another machine.

## Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/api/auth/register` | Create an account and sign in. Body: `email`, `password`. |
| `POST` | `/api/auth/login` | Sign in. Body: `email`, `password`. |
| `POST` | `/api/auth/logout` | End the session. |
| `POST` | `/api/auth/confirm` | Confirm an address. Body: `token`. |
| `POST` | `/api/auth/confirm/resend` | Send the confirmation letter again. Needs a session, no body. |
| `POST` | `/api/auth/forgot` | Start a password reset. Body: `email`. |
| `POST` | `/api/auth/reset` | Finish a password reset. Body: `token`, `password`. |
| `GET` | `/api/me` | The signed-in profile, or `401` when nobody is. |
| `PATCH` | `/api/me` | Save part of the profile. |
| `DELETE` | `/api/me` | Destroy the account and everything it holds. |
| `GET` | `/api/me/export` | Everything held about the account, as a JSON file. |
| `GET` | `/api/me/listening` | What the account's listening has come to: the ListenBrainz link and its history, light, stars, latest openings, the home star. |
| `PUT` | `/api/me/listenbrainz` | Link a ListenBrainz account. Body: `token` — checked once, never stored. |
| `DELETE` | `/api/me/listenbrainz` | Stop reading. What was gathered stays. |
| `POST` | `/api/me/listenbrainz/read` | Read ListenBrainz now. At most once a minute, and not while the history is being read. |
| `POST` | `/api/me/lastfm` | Bring a Last.fm history: the CSV file as the body, up to 64 MB. |
| `DELETE` | `/api/me/lastfm` | Forget every listen a Last.fm file brought. |
| `GET` | `/api/me/heard` | Every heard star of the current sky, as `[id, x, y]`. |
| `GET` | `/api/me/heard/{id}` | How often and since when one star has been heard. |
| `PUT` | `/api/me/letter` | Ask for the weekly letter. Body: `language` (`en` or `ru`). Needs a confirmed address. |
| `DELETE` | `/api/me/letter` | Stop the weekly letter. |
| `GET` | `/api/me/expedition` | The home port and the contracts, with their progress. |
| `PUT` | `/api/me/expedition` | Set out from an artist you love, once. Body: `mbid`. |
| `GET` | `/api/me/ship` | The ship: where it stands, its fuel, its routes and its last flight. |
| `POST` | `/api/me/ship/flights` | Fly the ship: `{"kind": "hop", "to": mbid}` or `{"kind": "blind"}`. |
| `GET` | `/api/me/economy` | The light and research there is to spend, and the catalogue of upgrades and lenses. |
| `POST` | `/api/me/economy/purchases` | Buy an upgrade or a lens: `{"item": "scanner"}`. |
| `GET` | `/api/me/telescope` | The telescope: what a look costs and covers, and the fields looked at. |
| `POST` | `/api/me/telescope/looks` | Look at a place on the sky: `{"x": 400, "y": 300}`. |
| `GET` | `/api/me/probes` | The probes out and back, and the stars they have read. |
| `POST` | `/api/me/probes` | Send a probe to a place on the sky: `{"x": 400, "y": 300}`. |
| `GET` | `/api/me/signal` | The radio from the dark: a random star of an uncharted sector. |
| `POST` | `/api/letter/stop?token=…` | Stop the weekly letter by the token in its link. No session. |

All answer JSON. A refusal carries a stable `code` beside an English `error`, `{"code": "email_taken", "error": "an account with that address already exists"}`, and the interface says the code in the reader's language rather than showing the English: [Refusals](/lyrid/reference/refusals/) has the shape and every code.

### The profile

```json
{
  "id": 1,
  "email": "ada@example.com",
  "mode": "explore",
  "canon_edition": 3,
  "home_port": "afdb7919-059d-43c1-b668-ba1d265e7e42",
  "halo_shape": "ring",
  "halo_colour": "azure",
  "camera": { "x": -31.22, "y": 187.08, "scale": 12.0 },
  "email_confirmed": true,
  "born": 1983,
  "letter": { "language": "en" },
  "admin": false
}
```

`PATCH /api/me` accepts `halo_shape`, `halo_colour`, `camera` and `born`, each optional. Only the fields present are written, so saving a camera does not clear a marker the client never touched. `born` is a year from 1900 to this one; `null` forgets it, and leaving it out leaves it alone. It returns the whole profile as it now stands. `letter` is `null` until the weekly letter is asked for. `mode` is `null` until a mode is chosen. `canon_edition` is the edition of the canon this person's progress has been [carried into](/lyrid/concepts/the-fog/#when-the-canon-changes), and is not written by any client. `home_port` is the MusicBrainz id of the star the [expedition](/lyrid/concepts/the-expedition/) set out from, `null` until it has; it is written only by `PUT /api/me/expedition`. `admin` says whether the account may read the stand's [admin page](/lyrid/guides/watching-a-stand/#the-admin-page), which is what the account panel shows the way in to it by; it is granted only from the server's command line, and the page asks the server again rather than trusting the flag.

## The mode is chosen once

`POST /api/auth/register` takes `email` and `password`, and nothing about a mode: a new profile starts with the question open, as every profile from before the fog was put back to. The interface then asks, on one screen for both.

`PUT /api/me/mode` takes `{"mode": "explore"}` or `{"mode": "create"}` and returns the profile. A second choice answers `409` rather than being ignored, because someone who thinks they have changed their mode should hear that they have not. Choosing `create` drops any openings the profile holds, since that mode keeps none.

`PATCH /api/me` has no `mode` field: a request carrying one is not refused, it simply has nothing to write, because the struct it parses into has no place to put it. Underneath both, a trigger on the column refuses to change or forget a chosen mode, whichever code asks ([ADR 0026](https://github.com/lacodda/lyrid/blob/main/docs/adr/0026-the-fog-and-progress-across-editions.md)).

This is a product rule — [why the choice is permanent](/lyrid/concepts/two-modes/) — and it is enforced on the server rather than in the interface. A rule the client alone keeps is a rule until the first `curl`.

## Sessions

A session is a random 256-bit token stored in the database and sent as a cookie:

- **`HttpOnly`** — no script can read the token, so an XSS hole cannot leak it. The consequence is that the page cannot tell whether it is signed in by looking at storage; it asks `/api/me`, and a `401` is the ordinary answer for a visitor rather than an error.
- **`SameSite=Lax`** — a link from elsewhere arrives signed in, a cross-site form post does not carry the session.
- **`Secure`** — only when [`LYRID_SECURE_COOKIE`](/lyrid/reference/configuration/) says so, because a `Secure` cookie over the stand's plain HTTP is never sent at all.
- **30 days**, checked against the database's own `now()` rather than the server's clock.

Sessions live in a table rather than in a signed token so that signing out actually ends one. A stateless token stays valid until it expires no matter what the user pressed; here the row is deleted, and the next request with that token is a `401`.

Passwords are stored as Argon2id PHC strings with a random per-password salt. A stored hash that has been corrupted into nonsense fails to verify rather than matching anything — including an empty password.

## Confirming an address

Registration issues a confirmation token in the same database transaction as the account — an account without one is an account that can never be confirmed and can never be told why — and mails a link, `{LYRID_PUBLIC_URL}/confirm?token=...`, after the transaction commits. Sending inside the transaction would hold a connection open across a round trip to a mail server, which is how one slow SMTP host empties the pool. A letter that fails to send does not undo the registration: the account exists either way, and there is a button to ask for the letter again.

`POST /api/auth/confirm` with `{token}` spends it and confirms the address. It answers `{"status":"confirmed"}`, or `400` with `token_invalid` for a token that is expired, already used, or was never issued — one answer and one code for all three, because none of them is the visitor's business: a link that says "this was already used" is a link that confirms a guess.

`POST /api/auth/confirm/resend` needs a session and takes no body. It sends the letter again and answers `{"status":"sent"}`, or `{"status":"already confirmed"}` if there is nothing left to do. It sits behind the session rather than behind an address typed into a form, because a form taking an address would let anyone post letters to anyone from this server.

Confirmation links last 24 hours, and spending one is a single `UPDATE ... WHERE used_at IS NULL`, so two clicks of the same link cannot both succeed — a read followed by a write would let both pass the read.

**Confirmation gates nothing except a password reset.** Signing in works and the sky opens, all before a single letter is answered. The only thing an unconfirmed address cannot do is receive a reset link, because a reset hands over an account to whoever reads a mailbox, and that has to be a mailbox someone has proven they can read.

## Resetting a password

`POST /api/auth/forgot` with `{email}` always answers `200` with `{"status":"sent if we know the address"}` — the same words whether or not the address has an account, so the form cannot be used to ask whether someone is a user here. Only a confirmed address actually receives a letter; an address nobody has proven ownership of is exactly the hole confirmation exists to close.

`POST /api/auth/reset` with `{token, password}` finishes it. The password is checked against the same ten-character floor as registration *before* the token is spent, so a token is never burnt on a password the server was going to refuse anyway — that would leave someone with a dead link and a typo. On success the server changes the password, deletes every session the account has open, retires any other live reset tokens, and clears the caller's own cookie. Ending every session is deliberate: a reset is what someone does when they believe their password is known to somebody else, and leaving that somebody else signed in answers only half the problem.

Reset links last 1 hour, shorter than confirmation links, because a reset link is a way into the account and not just a way of proving an address.

## The privacy charter: export and delete

`GET /api/me/export` needs a session and returns the whole account as a JSON file, sent with `Content-Disposition: attachment` so a browser saves it rather than displaying it — the point is to hand the data over, not show it. It holds `exported_at`, a short `note`, `account` (id, email, when it was confirmed, when it was created, whether it is an admin), `profile` (mode, the edition its progress reached, the home port, marker shape and colour, the camera and the frame it belongs to), `openings` (every star opened here, by MusicBrainz id, with when and how), `contracts` (each contract's kind, the star it is about, the label or scene of a station contract, its goal, the research it pays, the day of a contract of the day, when it was issued and when it was fulfilled - progress is not held, it is the openings counted), `flights` (the ship's log: each flight's kind, outcome, the stars it set off from and came out at, the fuel it burnt and when - where the ship stands and the fuel it holds are not held, they are this log and the openings read), `purchases` (each upgrade and lens bought, the currency and price it was bought at, and when - the balances are not held, they are the listens' light and the contracts' research less these and the looks), `looks` (each look through the telescope: the star it was nearest to, the light it cost and when), `probes` (each probe: the star it was aimed at, the stars it set out to read, in order, and when it left - how many of them it has read is not held, it is the hours since then), `silent_channels` (each channel that would not play for them, and the day; a month's worth, which is as long as they are kept), `sessions` (only their creation and expiry times), `listenbrainz` (the linked name, when it was linked and last read, where its history begins, or `null`), `weekly_letter` (its language and when it was asked for, or `null`) and `listens` — every row of the listening ledger, with its time, source (`listenbrainz` or `lastfm`), recording id, artist MBIDs, length, light and the minutes it was paid for (both `null` for a listen that paid nothing). The profile carries `born`. Session tokens and the letter's stop token are left out on purpose:  a token is a live credential, and an export is a file that gets mailed around and left in a downloads folder — handing over working keys to the account is not the same as handing over the data about it.

`DELETE /api/me` needs a session and destroys the account immediately and completely: one `DELETE FROM app_user`, and the profile, sessions, tokens, the ListenBrainz link, every listen, every opening, every contract, every flight, every look, every probe, every report of a silent channel and the weekly letter go with it through `ON DELETE CASCADE`. Not a flag, not a queue, not a promise to remove it within 30 days — a promise kept by a background job is a promise the user cannot check.

The usage counters described [below](/lyrid/reference/api/#usage-metrics) are untouched by a deletion, and correctly so: they hold no row about that person to delete.

The web page for both is at `/charter`.

## Listening

How linking works, what pays what and when listening is read is told in [Scrobbling](/lyrid/concepts/scrobbling/); the home star, the stars of your youth, Last.fm files and the letter in [your life on the sky](/lyrid/concepts/your-life-on-the-sky/). The shapes:

```json
{
  "link": {
    "name": "ada",
    "linked_at": "2026-10-10T12:00:00Z",
    "read_at": "2026-10-10T12:15:02Z",
    "failure": null,
    "history": { "from": "2006-10-11T20:36:59Z", "through": "2014-05-13T09:12:00Z" }
  },
  "light": 5330,
  "listens": 349,
  "from_file": 0,
  "stars": 25,
  "recent": [{ "id": 676690, "name": "Kiasmos", "opened_at": "2026-02-04T16:45:37Z" }],
  "home": { "id": 676690, "name": "Kiasmos", "x": 12.5, "y": -40.1 }
}
```

`GET /api/me/listening` answers this; `PUT` and `DELETE /api/me/listenbrainz` and both Last.fm routes answer it as it stands after the change, with `link: null` once unlinked. `failure` is a code — `unreachable`, `unknown_user`, `throttled` or `malformed` — for the interface to put into words, or `null` when the last read worked. `history` says where reading the history from before the link stands while it is still being read — `from` once the first read has asked where the listening begins, `through` once a read has finished — and is `null` once the reading has caught up with the link. `from_file` counts the listens a Last.fm file brought: what forgetting it would take back. `home` is `null` until something heard is on the sky.

`PUT /api/me/listenbrainz` refuses a token that does not look like one with `400` before asking anyone, answers `400` when ListenBrainz does not recognise it, `409` when that ListenBrainz account already feeds another lyrid account, and `502` when ListenBrainz did not answer. Linking the account already linked changes nothing.

`POST /api/me/listenbrainz/read` adds what the read brought, beside the summary: `{"listens": 3, "light": 45, "opened": 2, "listening": {...}}`. A second read within a minute is `429`; a read while the history is still being read is `409`, because the background is already reading it as fast as ListenBrainz allows. A failure on ListenBrainz's side is not an error of this request: the summary carries its code like any other state of the link.

`POST /api/me/lastfm` takes the exported CSV as the body and answers what it brought beside the summary: `{"scrobbles": 312, "unreadable": 2, "listens": 290, "named": 260, "opened": 45, "listening": {...}}` — scrobbles read, rows that were not one, listens new to the ledger, how many of those have an artist on the sky, and stars heard for the first time. A file with no time or no artist column is `400`. The file is not kept.

`PUT /api/me/letter` answers `{"letter": {"language": "en"}}`; asking again in another language moves the letter there. An unconfirmed address is `403`. `DELETE /api/me/letter` answers `{"letter": null}`. `POST /api/letter/stop?token=…` answers `{"status": "stopped"}` whether or not there was a letter to stop — either way none will come, and an answer that differed would let anyone test tokens. It is also the address in each letter's `List-Unsubscribe` header, so a mail client's own button posts here (RFC 8058).

`GET /api/me/heard/{id}` answers `{"listens": 0, "first_at": null, "last_at": null}` for a star never heard — the star exists, and not having heard it is a fact about it.

## What the two failures of signing in have in common

A wrong password and an address with no account give the same answer, in the same words:

```json
{ "code": "credentials_wrong", "error": "that address and password do not match an account" }
```

Telling them apart would turn the sign-in form into a way of asking whether a particular person has an account here, which is a fact about them and not ours to publish.

Registration is different and says plainly that an address is taken (`409`, `email_taken`). There is no way to offer an account and hide that the address already has one, and the address is discoverable by trying to register with it regardless.

## The camera and the frame it belongs to

A saved camera is stored with the frame it was taken in: the coordinate system the sky is drawn in. A new edition of the canon is laid out from the one before, so its stars start where they were and move little, and it keeps the frame - a camera saved before it still opens on the same part of the sky. A sky laid out fresh, from nothing, starts a frame of its own and moves every star, so a camera from the old frame is not stale, it is meaningless: the same numbers point somewhere else entirely. How far the stars moved between two editions is measured when the second is sealed ([building the sky](/lyrid/guides/building-the-sky/#a-sky-that-remembers-itself)).

So `GET /api/me` returns `camera: null` when what is stored belongs to a frame the sky is no longer drawn in. The rest of the profile comes back as normal; only the camera is dropped. Filling a stand again replaces its layout, but not its frame, so the cameras on it survive the fill.

A link wins over a saved camera. When the address carries a view (`#x,y,scale`) or a star (`/star/54`), that is where the sky opens: a fragment was put there by whoever sent the link, while the saved camera is only where you happened to stop last time.

The camera is not saved on every frame. The client sends one only when the view has really moved — more than half a screen at the current zoom, or a change of zoom by a quarter — measured against what the account already holds rather than against the previous frame, so a slow drift still eventually crosses the line.

## What is deliberately absent

- **No third-party sign-in.** It would put a rate-limited external service in the path of signing in, against the spirit of [ADR 0002](https://github.com/lacodda/lyrid/blob/main/docs/adr/0002-universe-from-open-dumps.md), and would not work on a stand with no route to the internet.
- **Little from the game.** Contracts, the ship's flights and the journal each bring their own tables when their versions arrive, as the listening ledger, the weekly letter and the fog's openings did. The profile holds a mode, an edition, a marker, a camera and, if given, a year of birth, and no columns are added ahead of the features that need them.
