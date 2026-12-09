//! Integration tests for POST /api/auth/session, DELETE /api/auth/session,
//! GET /api/auth/status.
//!
//! Uses tower::ServiceExt::oneshot against a freshly-built Axum app so we
//! exercise the real router, the real state, and the real file writes —
//! CLAUDE_VIEW_DATA_DIR is a process-global env var.

mod test_env {
    include!(concat!(env!("CARGO_MANIFEST_DIR"), "/../test_env.rs"));
}

use axum::{
    body::Body,
    http::{Request, StatusCode},
};
use claude_view_db::Database;
use claude_view_server::create_app;
use serde_json::json;
use tempfile::tempdir;
use tower::ServiceExt;

async fn build_app_in() -> axum::Router {
    let db = Database::new_in_memory().await.unwrap();
    create_app(db)
}

fn jwt_for(user_id: &str, expires_in: u64) -> String {
    use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
    let header = URL_SAFE_NO_PAD.encode(r#"{"alg":"HS256","typ":"JWT"}"#);
    let exp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs()
        + expires_in;
    let payload = URL_SAFE_NO_PAD.encode(format!(
        r#"{{"sub":"{user_id}","iss":"https://iebjyftoadahqptmfcio.supabase.co/auth/v1","aud":"authenticated","exp":{exp}}}"#
    ));
    let sig = URL_SAFE_NO_PAD.encode("fake-sig");
    format!("{header}.{payload}.{sig}")
}

#[tokio::test]
async fn post_session_persists_and_status_reflects() {
    if let Some(mut command) = test_env::command() {
        let fixture = tempdir().unwrap();
        command.env("CLAUDE_VIEW_DATA_DIR", fixture.path());
        test_env::run(command);
        return;
    }
    let dir = std::path::PathBuf::from(std::env::var_os("CLAUDE_VIEW_DATA_DIR").unwrap());
    let app = build_app_in().await;

    let body = json!({
        "access_token": jwt_for("u-abc", 3600),
        "refresh_token": "rft_abc",
        "expires_in": 3600,
        "user_id": "u-abc",
        "email": "abc@example.com"
    });
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/auth/session")
                .header("content-type", "application/json")
                .body(Body::from(body.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let resp = app
        .oneshot(
            Request::builder()
                .uri("/api/auth/status")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let bytes = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(json["authenticated"], true);
    assert_eq!(json["user_id"], "u-abc");
    assert_eq!(json["email"], "abc@example.com");
    assert!(dir.join("auth-session.json").exists());
}

#[tokio::test]
async fn delete_session_clears_state_and_file() {
    if let Some(mut command) = test_env::command() {
        let fixture = tempdir().unwrap();
        command.env("CLAUDE_VIEW_DATA_DIR", fixture.path());
        test_env::run(command);
        return;
    }
    let dir = std::path::PathBuf::from(std::env::var_os("CLAUDE_VIEW_DATA_DIR").unwrap());
    let app = build_app_in().await;

    let body = json!({
        "access_token": jwt_for("u-del", 3600),
        "refresh_token": "rft_del",
        "expires_in": 3600,
        "user_id": "u-del"
    });
    let _ = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/auth/session")
                .header("content-type", "application/json")
                .body(Body::from(body.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();

    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("DELETE")
                .uri("/api/auth/session")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::NO_CONTENT);
    assert!(!dir.join("auth-session.json").exists());

    let resp = app
        .oneshot(
            Request::builder()
                .uri("/api/auth/status")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    let bytes = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(json["authenticated"], false);
}

#[tokio::test]
async fn status_without_session_returns_authenticated_false() {
    if let Some(mut command) = test_env::command() {
        let fixture = tempdir().unwrap();
        command.env("CLAUDE_VIEW_DATA_DIR", fixture.path());
        test_env::run(command);
        return;
    }
    let app = build_app_in().await;
    let resp = app
        .oneshot(
            Request::builder()
                .uri("/api/auth/status")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let bytes = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(json["authenticated"], false);
}

#[tokio::test]
async fn post_session_rejects_malformed_body() {
    if let Some(mut command) = test_env::command() {
        let fixture = tempdir().unwrap();
        command.env("CLAUDE_VIEW_DATA_DIR", fixture.path());
        test_env::run(command);
        return;
    }
    let app = build_app_in().await;
    let resp = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/auth/session")
                .header("content-type", "application/json")
                .body(Body::from("{}"))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
}
