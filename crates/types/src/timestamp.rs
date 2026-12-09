//! UTC timestamps for persisted records and API fields.

use jiff::Timestamp;

/// Preserve the existing RFC 3339 UTC offset and 0/3/6/9-digit precision.
pub fn format_utc(timestamp: Timestamp) -> String {
    let nanos = timestamp.subsec_nanosecond();
    let format = if nanos == 0 {
        "%Y-%m-%dT%H:%M:%S+00:00"
    } else if nanos % 1_000_000 == 0 {
        "%Y-%m-%dT%H:%M:%S%.3f+00:00"
    } else if nanos % 1_000 == 0 {
        "%Y-%m-%dT%H:%M:%S%.6f+00:00"
    } else {
        "%Y-%m-%dT%H:%M:%S%.9f+00:00"
    };
    timestamp.strftime(format).to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preserves_utc_offset_and_fractional_precision() {
        for fraction in ["", ".001", ".001230", ".123456789"] {
            let utc = format!("2026-04-01T00:00:00{fraction}+00:00");
            assert_eq!(format_utc(utc.parse().unwrap()), utc);
        }
    }
}
