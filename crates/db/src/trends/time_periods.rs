//! Week period bounds calculations.

use jiff::{civil::Weekday, tz::TimeZone, Timestamp};

/// Get the bounds for the current week (Monday 00:00 UTC to now).
/// Returns `(start_timestamp, end_timestamp)` as Unix seconds.
pub fn current_week_bounds() -> (i64, i64) {
    let now = Timestamp::now();
    (monday_utc(now), now.as_second())
}

/// Get the bounds for the previous week (Monday 00:00 to Sunday 23:59:59 UTC).
/// Returns `(start_timestamp, end_timestamp)` as Unix seconds.
pub fn previous_week_bounds() -> (i64, i64) {
    let monday = monday_utc(Timestamp::now());
    (monday - 7 * 86_400, monday - 1)
}

fn monday_utc(now: Timestamp) -> i64 {
    let date = TimeZone::UTC.to_datetime(now).date();
    let midnight = TimeZone::UTC.to_timestamp(date.at(0, 0, 0, 0)).unwrap();
    midnight.as_second() - i64::from(date.weekday().since(Weekday::Monday)) * 86_400
}
