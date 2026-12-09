# Temporary upstream security compatibility patch

Source: https://crates.io/crates/utoipa-swagger-ui/10.0.2
Upstream: https://github.com/juhaku/utoipa
Upstream commit: `c7fd8ade4400fba4b68da107a2f7b8dc75c36570`
Published crate SHA-256: `4f1fd2f9615838885c6ff4115fde8a2b58825dc7b4617f78d29c167377a15c92`

Version 10.0.2 requires zip 9 and supplies the Utoipa 6 integration.
The local build-script patch keeps extracted archive permissions within
ordinary `0o777` bits. The public API and optional features are unchanged.

Remove the patch once upstream masks special permission bits.
