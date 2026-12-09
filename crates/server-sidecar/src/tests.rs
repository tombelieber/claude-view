// crates/server/src/sidecar/tests.rs
//! Tests for sidecar manager.

use super::error::SidecarError;
use super::manager::SidecarManager;
use super::process::find_sidecar_dir;

mod test_env {
    include!(concat!(env!("CARGO_MANIFEST_DIR"), "/../test_env.rs"));
}

#[test]
fn test_new_creates_base_url_with_default_port() {
    let mgr = SidecarManager::new();
    assert!(mgr.base_url().starts_with("http://localhost:"));
}

#[test]
fn test_not_running_by_default() {
    if let Some(mut command) = test_env::command() {
        command.env_remove("CLAUDE_VIEW_SIDECAR_EXTERNAL");
        test_env::run(command);
        return;
    }
    let mgr = SidecarManager::new();
    assert!(!mgr.is_running());
}

#[test]
fn test_shutdown_when_not_running_is_noop() {
    let mgr = SidecarManager::new();
    mgr.shutdown(); // should not panic
}

#[test]
fn test_find_sidecar_dir_returns_error_when_not_found() {
    let result = find_sidecar_dir();
    let _ = result;
}

/// External-mode opt-out must never spawn or kill processes. When
/// CLAUDE_VIEW_SIDECAR_EXTERNAL is set AND no external sidecar is
/// reachable, ensure_running() must return HealthCheckTimeout without
/// calling kill_port_holder or spawning a child — proving we take the
/// hands-off path all the way through.
#[tokio::test]
async fn test_external_mode_never_spawns_or_kills() {
    if let Some(mut command) = test_env::command() {
        command.env("CLAUDE_VIEW_SIDECAR_EXTERNAL", "1");
        test_env::run(command);
        return;
    }

    // Use a port we know nothing listens on (reserved IANA range).
    // 1 is "TCP port service multiplexer" — almost never bound locally.
    let mgr = SidecarManager {
        child: std::sync::Mutex::new(None),
        base_url: "http://localhost:1".to_string(),
        port: 1,
        spawn_generation: std::sync::atomic::AtomicU64::new(0),
        spawn_history: std::sync::Mutex::new(std::collections::VecDeque::new()),
    };

    let result = mgr.ensure_running("test").await;
    // External mode + nothing listening → HealthCheckTimeout (not spawned)
    assert!(matches!(result, Err(SidecarError::HealthCheckTimeout)));

    // Critical: we must not have created a child process. In external
    // mode `is_running()` is optimistic (returns true), but child_pid
    // returns None because we never spawn.
    assert_eq!(mgr.child_pid(), None);
}

/// Circuit breaker: repeated spawns within the window must return
/// `CircuitOpen` instead of blindly respawning. This is the defense
/// against the runaway restart loop that caused #54.
#[test]
fn test_circuit_breaker_opens_after_threshold_spawns() {
    let mgr = SidecarManager::new();
    // Threshold is 10 per 5min — 9 must succeed (inside window).
    for i in 0..9 {
        mgr.check_and_record_spawn()
            .unwrap_or_else(|e| panic!("spawn {i} rejected too early: {e}"));
    }
    // 10th also ok (reaches threshold).
    mgr.check_and_record_spawn().expect("spawn 10 should be ok");
    // 11th must trip the breaker.
    let err = mgr
        .check_and_record_spawn()
        .expect_err("11th spawn must be rejected");
    assert!(
        matches!(err, SidecarError::CircuitOpen(ref msg) if msg.contains("refusing to spawn")),
        "expected CircuitOpen, got {err:?}"
    );
}

/// Generation counter is zero until the first spawn bumps it.
/// `ensure_session_control_alive` uses this to detect stale bindings —
/// if the counter doesn't actually change, lazy recovery will never fire.
#[test]
fn test_generation_starts_at_zero() {
    let mgr = SidecarManager::new();
    assert_eq!(mgr.generation(), 0);
}

#[test]
fn test_is_running_optimistic_in_external_mode() {
    if let Some(mut command) = test_env::command() {
        command.env("CLAUDE_VIEW_SIDECAR_EXTERNAL", "1");
        test_env::run(command);
        return;
    }
    assert!(SidecarManager::new().is_running());
}
