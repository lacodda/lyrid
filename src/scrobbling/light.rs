//! What a listen is worth (bank 35: light is paid for minutes of real
//! listening, and the new pays far more than the familiar), and what keeps a
//! listen that never happened from paying (ADR 0035).
//!
//! The whole rule, in one place:
//!
//! - a minute of listening gathers **one** light;
//! - a minute spent on a star you have heard **fewer than ten times** before
//!   gathers **five**;
//! - minutes are the recording's length, rounded, at least one and at most
//!   fifteen; a listen that does not say how long it was counts as three;
//! - a listen counts **no more minutes than passed before the next one**, as
//!   far as the ledger knows the next one: two songs cannot both have played
//!   in the same three minutes, and a listen followed within half a minute
//!   pays nothing;
//! - a listen **submitted together with others** -- an import, a backlog, a
//!   script -- pays nothing;
//! - a **day pays for [`DAY_MINUTES`]** of listening at most, by the day it was
//!   heard in UTC; a listen past that pays nothing, and the one that reaches it
//!   pays for what was left;
//! - a listen credited to several artists opens every one of them and pays
//!   once, at the rate of the newest;
//! - a listen nobody could name still pays, at the familiar rate: it was real
//!   listening, it simply opens nothing;
//! - a listen from before the link, or from a file, pays **nothing** -- but it
//!   is still listening, and it counts towards what is familiar (ADR 0020).
//!
//! Every listen that pays nothing still opens its stars and still counts
//! towards what is familiar: the guards are about light, not about the sky.
//!
//! Pure arithmetic over what is already known, so the rule is tested here and
//! not described to a database.

use std::collections::HashMap;

use time::{Date, OffsetDateTime, UtcOffset};
use uuid::Uuid;

/// Below this many earlier listens, a star is still new to you.
pub const NEW_UNTIL: i64 = 10;
/// Light per minute for a star that is still new.
pub const NEW_RATE: i32 = 5;
/// Light per minute for everything else.
pub const FAMILIAR_RATE: i32 = 1;
/// The minutes counted for a listen that does not report its length: about a
/// song.
pub const UNKNOWN_MINUTES: i32 = 3;
/// The most minutes one listen can count for. A two-hour "track" is a mix, a
/// podcast, or a number someone typed; the ceiling keeps one claim from being
/// worth a week of listening.
pub const MAX_MINUTES: i32 = 15;
/// The most minutes of listening one day pays for: sixteen hours, the waking
/// day of someone who has music on from morning to night. Past it a day is
/// not a person listening, and pays nothing more.
pub const DAY_MINUTES: i32 = 960;

/// The minutes a listen counts for by its length alone.
pub fn minutes(seconds: Option<i32>) -> i32 {
    match seconds {
        // Rounded to the nearest minute, so a 3:40 song is four and a 3:20 one
        // is three, and never less than one: a scrobble means it was played.
        Some(seconds) => ((seconds + 30) / 60).clamp(1, MAX_MINUTES),
        None => UNKNOWN_MINUTES,
    }
}

/// The whole minutes in a gap between two listens, rounded as a length is.
fn gap_minutes(gap: time::Duration) -> i32 {
    let seconds = gap.whole_seconds().max(0);
    i32::try_from((seconds + 30) / 60).unwrap_or(i32::MAX)
}

/// The day a moment falls in, in UTC: the day whose minutes it counts against.
pub fn day_of(at: OffsetDateTime) -> Date {
    at.to_offset(UtcOffset::UTC).date()
}

/// One listen in the order it was heard, as the rule sees it.
#[derive(Debug, Clone, Copy)]
pub struct Heard<'a> {
    pub artists: &'a [Uuid],
    pub seconds: Option<i32>,
    /// When it was heard.
    pub at: OffsetDateTime,
    /// Whether this listen is being paid for now: a new listen heard while the
    /// account was linked. A listen already in the ledger, one from before the
    /// link and one from a file all pass through the count without a price.
    pub pays: bool,
    /// Submitted to ListenBrainz in one request with other listens.
    pub batched: bool,
}

/// What a listen was paid: the minutes it counted for, and the light.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Paid {
    pub minutes: i32,
    pub light: i32,
}

/// What pricing knows beyond the listens it is pricing.
#[derive(Debug, Clone, Default)]
pub struct Known {
    /// How many times each artist had been heard before the first listen.
    pub before: HashMap<Uuid, i64>,
    /// When the ledger's next listen after the last one was heard, if it holds
    /// one: what bounds the last listen's minutes.
    pub after: Option<OffsetDateTime>,
    /// The minutes each day has already paid for, by listens not among these.
    pub paid: HashMap<Date, i32>,
}

/// What each listen pays, in the order given, or `None` for a listen that
/// pays nothing.
///
/// `timeline` must be in the order the listens were heard. Every listen raises
/// the count of every artist it credits, paid or not, so the eleventh listen of
/// a new star pays as familiar exactly as it would have if each listen had
/// been read on its own -- and a star heard five hundred times before the link
/// is familiar on the first listen after it. Each listen is bounded by the one
/// after it in the timeline, whether that one is paid or not, and the last one
/// by `known.after`.
pub fn price(timeline: &[Heard<'_>], known: &Known) -> Vec<Option<Paid>> {
    let mut heard = known.before.clone();
    let mut paid = known.paid.clone();
    timeline
        .iter()
        .enumerate()
        .map(|(index, listen)| {
            let new = listen.artists.iter().any(|artist| heard.get(artist).copied().unwrap_or(0) < NEW_UNTIL);
            for artist in listen.artists {
                *heard.entry(*artist).or_insert(0) += 1;
            }
            if !listen.pays || listen.batched {
                return None;
            }
            let next = timeline.get(index + 1).map(|next| next.at).or(known.after);
            let mut counted = minutes(listen.seconds);
            if let Some(next) = next {
                counted = counted.min(gap_minutes(next - listen.at));
            }
            let day = paid.entry(day_of(listen.at)).or_insert(0);
            counted = counted.min(DAY_MINUTES - *day);
            if counted <= 0 {
                return None;
            }
            *day += counted;
            let rate = if new { NEW_RATE } else { FAMILIAR_RATE };
            Some(Paid {
                minutes: counted,
                light: counted * rate,
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn artist(n: u128) -> Uuid {
        Uuid::from_u128(n)
    }

    /// A moment `minutes` after noon on a fixed day, UTC.
    fn at(minutes: i64) -> OffsetDateTime {
        OffsetDateTime::from_unix_timestamp(1_790_000_000 - 1_790_000_000 % 86_400 + 12 * 3600).unwrap() + time::Duration::minutes(minutes)
    }

    fn paid(artists: &[Uuid], seconds: Option<i32>, minute: i64) -> Heard<'_> {
        Heard {
            artists,
            seconds,
            at: at(minute),
            pays: true,
            batched: false,
        }
    }

    fn unpaid(artists: &[Uuid], minute: i64) -> Heard<'_> {
        Heard {
            pays: false,
            ..paid(artists, Some(180), minute)
        }
    }

    /// Listens an hour apart, so no gap bounds them.
    fn spaced<'a>(listens: impl IntoIterator<Item = (&'a [Uuid], Option<i32>, bool)>) -> Vec<Heard<'a>> {
        listens
            .into_iter()
            .zip(0..)
            .map(|((artists, seconds, pays), hour)| Heard {
                pays,
                ..paid(artists, seconds, hour * 60)
            })
            .collect()
    }

    fn with_before(before: HashMap<Uuid, i64>) -> Known {
        Known { before, ..Known::default() }
    }

    fn lights(prices: &[Option<Paid>]) -> Vec<Option<i32>> {
        prices.iter().map(|paid| paid.map(|paid| paid.light)).collect()
    }

    #[test]
    fn minutes_round_and_stay_inside_their_bounds() {
        assert_eq!(minutes(Some(200)), 3);
        assert_eq!(minutes(Some(220)), 4);
        assert_eq!(minutes(Some(5)), 1, "a scrobble means it was played");
        assert_eq!(minutes(Some(7200)), MAX_MINUTES);
        assert_eq!(minutes(None), UNKNOWN_MINUTES);
    }

    #[test]
    fn a_new_star_pays_five_times_what_a_familiar_one_does() {
        let new = [artist(1)];
        let familiar = [artist(2)];
        let known = with_before(HashMap::from([(familiar[0], 400)]));

        let prices = price(&spaced([(&new[..], Some(240), true), (&familiar[..], Some(240), true)]), &known);
        assert_eq!(lights(&prices), vec![Some(4 * NEW_RATE), Some(4 * FAMILIAR_RATE)]);
        assert_eq!(prices[0].map(|paid| paid.minutes), Some(4), "the minutes are kept beside the light");
    }

    #[test]
    fn a_star_stops_being_new_on_its_tenth_earlier_listen() {
        let star = [artist(1)];
        // Nine earlier listens: still new. Ten: familiar.
        assert_eq!(
            lights(&price(&[paid(&star, Some(60), 0)], &with_before(HashMap::from([(star[0], NEW_UNTIL - 1)])))),
            vec![Some(NEW_RATE)]
        );
        assert_eq!(
            lights(&price(&[paid(&star, Some(60), 0)], &with_before(HashMap::from([(star[0], NEW_UNTIL)])))),
            vec![Some(FAMILIAR_RATE)]
        );
    }

    #[test]
    fn listens_within_one_read_count_towards_each_other() {
        // An album of a star nobody had heard, twelve tracks in one read: the
        // first ten are new, the last two are not -- the same as if each had
        // been read on its own.
        let star = [artist(1)];
        let album = spaced((0..12).map(|_| (&star[..], Some(60), true)));
        let prices = lights(&price(&album, &Known::default()));
        assert_eq!(prices[..10], [Some(NEW_RATE); 10]);
        assert_eq!(prices[10..], [Some(FAMILIAR_RATE); 2]);
    }

    #[test]
    fn a_shared_credit_pays_once_at_the_rate_of_its_newest_artist() {
        let credit = [artist(1), artist(2)];
        let prices = price(&[paid(&credit, Some(180), 0)], &with_before(HashMap::from([(credit[0], 50)])));
        assert_eq!(lights(&prices), vec![Some(3 * NEW_RATE)]);
    }

    #[test]
    fn a_shared_credit_counts_as_a_listen_of_every_artist_on_it() {
        // The guest is heard on the first listen too, so after ten shared
        // listens the guest's own record is no longer new.
        let credit = [artist(1), artist(2)];
        let guest = [artist(2)];
        let mut listens: Vec<(&[Uuid], Option<i32>, bool)> = (0..10).map(|_| (&credit[..], Some(60), true)).collect();
        listens.push((&guest[..], Some(60), true));
        let prices = lights(&price(&spaced(listens), &Known::default()));
        assert_eq!(prices[10], Some(FAMILIAR_RATE));
    }

    #[test]
    fn a_listen_nobody_could_name_pays_as_familiar() {
        assert_eq!(
            lights(&price(&[paid(&[], None, 0)], &Known::default())),
            vec![Some(UNKNOWN_MINUTES * FAMILIAR_RATE)]
        );
    }

    #[test]
    fn the_past_pays_nothing_and_still_makes_a_star_familiar() {
        // Ten listens from before the link, then one after it: the history is
        // free, and it has used up the star's newness.
        let star = [artist(1)];
        let mut timeline: Vec<Heard<'_>> = (0..10).map(|hour| unpaid(&star, hour * 60)).collect();
        timeline.push(paid(&star, Some(60), 11 * 60));
        let prices = lights(&price(&timeline, &Known::default()));
        assert_eq!(prices[..10], [None; 10]);
        assert_eq!(prices[10], Some(FAMILIAR_RATE));
    }

    #[test]
    fn a_listen_counts_no_more_minutes_than_passed_before_the_next() {
        // A four-minute song followed two minutes later: it played two. One
        // followed within half a minute played nothing that counts. The last
        // one has nothing after it in the read, and the ledger says when the
        // next listen came.
        let star = [artist(1)];
        let timeline = [
            paid(&star, Some(240), 0),
            paid(&star, Some(240), 2),
            paid(&star, Some(240), 2),
            paid(&star, Some(600), 3),
        ];
        let known = Known {
            after: Some(at(9)),
            ..Known::default()
        };
        let prices = price(&timeline, &known);
        let minutes: Vec<Option<i32>> = prices.iter().map(|paid| paid.map(|paid| paid.minutes)).collect();
        assert_eq!(minutes, vec![Some(2), None, Some(1), Some(6)]);
    }

    #[test]
    fn a_listen_with_nothing_after_it_counts_its_length() {
        let star = [artist(1)];
        assert_eq!(price(&[paid(&star, Some(600), 0)], &Known::default())[0].map(|paid| paid.minutes), Some(10));
    }

    #[test]
    fn a_listen_already_in_the_ledger_still_bounds_the_one_before_it() {
        // A listen already in the ledger, unpaid now, is still the next one.
        let star = [artist(1)];
        let prices = price(&[paid(&star, Some(600), 0), unpaid(&star, 4)], &Known::default());
        assert_eq!(prices[0].map(|paid| paid.minutes), Some(4));
    }

    #[test]
    fn a_listen_submitted_with_others_pays_nothing_and_still_counts_towards_the_familiar() {
        let star = [artist(1)];
        let mut timeline = spaced((0..11).map(|_| (&star[..], Some(180), true)));
        for listen in &mut timeline[..10] {
            listen.batched = true;
        }
        let prices = lights(&price(&timeline, &Known::default()));
        assert_eq!(prices[..10], [None; 10]);
        assert_eq!(prices[10], Some(3 * FAMILIAR_RATE), "the batch used up the star's newness");
    }

    #[test]
    fn a_day_pays_for_so_many_minutes_and_no_more() {
        // Fifteen-minute listens back to back from midnight: the day pays for
        // DAY_MINUTES of them, the listen that reaches the ceiling for what
        // was left of it, and nothing after. The next day starts afresh.
        let star = [artist(1)];
        let midnight = at(-12 * 60);
        let timeline: Vec<Heard<'_>> = (0..70)
            .map(|n| Heard {
                at: midnight + time::Duration::minutes(n * 15),
                ..paid(&star, Some(900), 0)
            })
            .collect();
        let prices = price(&timeline, &Known::default());
        let minutes: i32 = prices.iter().flatten().map(|paid| paid.minutes).sum();
        assert_eq!(minutes, DAY_MINUTES);
        assert!(prices[64..].iter().all(Option::is_none), "past the ceiling, nothing");

        let tomorrow = Heard {
            at: midnight + time::Duration::days(1),
            ..paid(&star, Some(900), 0)
        };
        let mut two_days = timeline;
        two_days.push(tomorrow);
        assert_eq!(price(&two_days, &Known::default()).last().copied().flatten().map(|paid| paid.minutes), Some(15));
    }

    #[test]
    fn a_day_already_paid_in_the_ledger_counts_against_its_ceiling() {
        let star = [artist(1)];
        let known = Known {
            paid: HashMap::from([(day_of(at(0)), DAY_MINUTES - 2)]),
            ..Known::default()
        };
        let prices = price(&spaced([(&star[..], Some(600), true), (&star[..], Some(600), true)]), &known);
        assert_eq!(prices[0].map(|paid| paid.minutes), Some(2), "what was left of the day");
        assert_eq!(prices[1], None);
    }

    #[test]
    fn every_paid_listen_pays_something() {
        // The ledger refuses a paid listen worth nothing (CHECK light > 0 and
        // minutes > 0); the rule must never produce one.
        for seconds in [None, Some(1), Some(29), Some(31), Some(100_000)] {
            for before in [0, NEW_UNTIL, 10_000] {
                for next in [None, Some(0), Some(1), Some(29), Some(31), Some(10_000)] {
                    let star = [artist(9)];
                    let known = Known {
                        before: HashMap::from([(star[0], before)]),
                        after: next.map(|seconds| at(0) + time::Duration::seconds(seconds)),
                        ..Known::default()
                    };
                    let prices = price(&[paid(&star, seconds, 0)], &known);
                    assert!(
                        prices[0].is_none_or(|paid| paid.light > 0 && paid.minutes > 0),
                        "{seconds:?} after {before}, next {next:?}"
                    );
                }
            }
        }
    }
}
