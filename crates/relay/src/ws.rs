//! WebSocket message router — the entirety of the relay's runtime behavior.
//!
//! On connect:
//!   1. Validate JWT (via query param `?token=JWT`).
//!   2. First message must be `register_device` with {device_id, platform, display_name}.
//!   3. Verify the device belongs to the JWT's user_id via DeviceCache.
//!   4. Register DeviceConnection in the state.connections map.
//!   5. Reply `auth_ok` and await incoming messages.
//!
//! During connection:
//!   - `session_update {to_device_id, payload_b64, push_hint?}` → route to target,
//!     or OneSignal push if target is offline
//!   - `terminate_request {target_device_id}` → close the target's WS (if it's the
//!     caller's own revoked device)
//!   - `re_auth {new_jwt}` → re-validate, reset the JWT expiry timer
//!   - `pong` → heartbeat response
//!
//! On disconnect: remove self from state.connections, log.

use std::sync::Arc;
use std::time::{Duration, Instant};

use axum::{
    extract::{
        ws::{Message, Utf8Bytes, WebSocket, WebSocketUpgrade},
        Query, State,
    },
    http::StatusCode,
    response::{IntoResponse, Response},
};
use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use tokio::sync::{mpsc, Notify};
use tracing::{error, info, warn};

use crate::auth::validate_jwt_claims;
use crate::state::{DeviceConnection, RelayState};
use crate::supabase::is_valid_device_id;

/// Max concurrent WS connections on a single relay instance.
const MAX_CONNECTIONS: usize = 10_000;

/// Heartbeat ping interval. Client must `pong` within 2 missed pings or we close.
const PING_INTERVAL: Duration = Duration::from_secs(30);

/// Max time allowed for the client to send `register_device` after WS upgrade.
const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(10);

/// Bounded outbound message queue depth per connected device.
const OUTBOUND_CHANNEL_CAPACITY: usize = 256;

/// Max inbound WS frame/message size (1 MiB).
const MAX_WS_MESSAGE_BYTES: usize = 1024 * 1024;

/// Cap sleep_until durations to avoid platform Instant overflow on far-future claims.
const MAX_EXPIRY_SLEEP_SECS: u64 = 365 * 24 * 3600;

fn now_unix_secs() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

fn expiry_instant_from_exp(exp: u64) -> tokio::time::Instant {
    let remaining = exp
        .saturating_sub(now_unix_secs())
        .min(MAX_EXPIRY_SLEEP_SECS);
    tokio::time::Instant::now() + Duration::from_secs(remaining)
}

fn try_send_msg(conn: &DeviceConnection, msg: String) {
    match conn.tx.try_send(msg) {
        Ok(()) => {}
        Err(mpsc::error::TrySendError::Full(_)) => {
            warn!(
                user_id = %conn.user_id,
                device_id = %conn.device_id,
                "Dropping outbound WS message — send buffer full"
            );
        }
        Err(mpsc::error::TrySendError::Closed(_)) => {}
    }
}

/// Query params for the WS upgrade URL. JWT can be passed via `?token=...`
/// (because the WebSocket client can't set custom headers in the browser).
#[derive(Debug, Deserialize)]
pub struct WsQuery {
    token: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ClientMsg {
    RegisterDevice {
        device_id: String,
        platform: String,
        #[allow(dead_code)]
        display_name: String,
    },
    SessionUpdate {
        to_device_id: String,
        payload_b64: String,
        push_hint: Option<String>,
        push_title: Option<String>,
    },
    TerminateRequest {
        target_device_id: String,
    },
    ReAuth {
        new_jwt: String,
    },
    Pong,
}

#[derive(Debug, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ServerMsg<'a> {
    AuthOk {
        user_id: &'a str,
        device_count: usize,
    },
    AuthError {
        code: &'a str,
        message: &'a str,
    },
    SessionUpdate {
        from_device_id: &'a str,
        payload_b64: &'a str,
    },
    DeviceRevoked {
        device_id: &'a str,
        reason: &'a str,
    },
    ReAuthOk,
    ReAuthError {
        code: &'a str,
    },
    Ping,
}

pub async fn ws_handler(
    ws: WebSocketUpgrade,
    Query(params): Query<WsQuery>,
    State(state): State<RelayState>,
) -> Response {
    // Enforce global connection cap BEFORE the upgrade.
    if state.connections.len() >= MAX_CONNECTIONS {
        warn!(
            current = state.connections.len(),
            max = MAX_CONNECTIONS,
            "Rejecting WS upgrade — at connection limit"
        );
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    }

    // Validate JWT (required in query param — browsers can't set headers on upgrade).
    let jwt = match params.token {
        Some(t) => t,
        None => {
            warn!("WS upgrade rejected — no token");
            return StatusCode::UNAUTHORIZED.into_response();
        }
    };

    let claims = match validate_jwt_claims(&jwt, state.supabase_auth.as_ref()) {
        Ok(c) => c,
        Err(e) => {
            warn!(error = %e, "WS upgrade rejected — JWT validation failed");
            return StatusCode::UNAUTHORIZED.into_response();
        }
    };
    if claims.exp <= now_unix_secs() {
        warn!("WS upgrade rejected — JWT expired");
        return StatusCode::UNAUTHORIZED.into_response();
    }

    ws.max_message_size(MAX_WS_MESSAGE_BYTES)
        .max_frame_size(MAX_WS_MESSAGE_BYTES)
        .on_upgrade(move |socket| handle_socket(socket, state, claims.user_id, claims.exp))
        .into_response()
}

async fn handle_socket(socket: WebSocket, state: RelayState, user_id: String, initial_exp: u64) {
    let (mut sink, mut stream) = socket.split();

    // First message must be `register_device` within the handshake timeout.
    let first = match tokio::time::timeout(HANDSHAKE_TIMEOUT, stream.next()).await {
        Ok(Some(Ok(Message::Text(t)))) => t,
        Err(_) => {
            warn!(user_id = %user_id, "WS handshake timed out waiting for register_device");
            let _ = send(
                &mut sink,
                ServerMsg::AuthError {
                    code: "AUTH_TIMEOUT",
                    message: "Timed out waiting for register_device",
                },
            )
            .await;
            return;
        }
        _ => {
            let _ = send(
                &mut sink,
                ServerMsg::AuthError {
                    code: "AUTH_FIRST_MESSAGE",
                    message: "First message must be register_device",
                },
            )
            .await;
            return;
        }
    };

    let (device_id, platform) = match serde_json::from_str::<ClientMsg>(&first) {
        Ok(ClientMsg::RegisterDevice {
            device_id,
            platform,
            display_name: _,
        }) => (device_id, platform),
        _ => {
            let _ = send(
                &mut sink,
                ServerMsg::AuthError {
                    code: "AUTH_BAD_FIRST_MESSAGE",
                    message: "First message must be register_device",
                },
            )
            .await;
            return;
        }
    };

    if !is_valid_device_id(&device_id) {
        let _ = send(
            &mut sink,
            ServerMsg::AuthError {
                code: "INVALID_DEVICE_ID",
                message: "Malformed device_id",
            },
        )
        .await;
        return;
    }

    // Verify this device belongs to this user via the cache.
    match state.device_cache.get(&user_id, &device_id).await {
        Ok(Some(_device_row)) => {}
        Ok(None) => {
            let _ = send(
                &mut sink,
                ServerMsg::AuthError {
                    code: "DEVICE_NOT_OWNED",
                    message: "Device not registered to this user",
                },
            )
            .await;
            return;
        }
        Err(e) => {
            error!(error = %e, "Device cache lookup failed — treating as unauthorized");
            let _ = send(
                &mut sink,
                ServerMsg::AuthError {
                    code: "SUPABASE_UNREACHABLE",
                    message: "Could not verify device ownership",
                },
            )
            .await;
            return;
        }
    }

    // Create the connection with a bounded outbound channel and register it.
    let (tx, mut rx) = mpsc::channel::<String>(OUTBOUND_CHANNEL_CAPACITY);
    let revoke_notify = Arc::new(Notify::new());
    let conn = Arc::new(DeviceConnection {
        user_id: user_id.clone(),
        device_id: device_id.clone(),
        platform,
        tx,
        revoke_notify: revoke_notify.clone(),
        connected_at: Instant::now(),
    });
    state.connections.insert(conn.self_key(), conn.clone());

    info!(
        user_id = %user_id,
        device_id = %device_id,
        total = state.connections.len(),
        "Device connected"
    );

    // Send auth_ok.
    let device_count = state.connections_for_user(&user_id).len();
    if send(
        &mut sink,
        ServerMsg::AuthOk {
            user_id: &user_id,
            device_count,
        },
    )
    .await
    .is_err()
    {
        state.remove_connection_if_same(&conn);
        return;
    }

    // Spawn the outbound forwarder (drains `rx` to the socket).
    let mut outbound_task = tokio::spawn(async move {
        while let Some(msg) = rx.recv().await {
            if sink
                .send(Message::Text(Utf8Bytes::from(msg)))
                .await
                .is_err()
            {
                break;
            }
        }
    });

    // Main loop: ping + JWT expiry + termination + message handling.
    let rate_limit_key = conn.self_key();
    let mut jwt_expiry = Box::pin(tokio::time::sleep_until(expiry_instant_from_exp(
        initial_exp,
    )));
    let mut ping_tick = tokio::time::interval(PING_INTERVAL);
    ping_tick.tick().await; // skip first immediate tick
    let mut missed_pongs = 0u8;

    loop {
        tokio::select! {
            _ = revoke_notify.notified() => {
                info!(
                    user_id = %user_id,
                    device_id = %device_id,
                    "Closing WS — terminated by revoke request"
                );
                break;
            }
            _ = &mut jwt_expiry => {
                warn!(
                    user_id = %user_id,
                    device_id = %device_id,
                    "Closing WS — JWT expired"
                );
                let err = serde_json::to_string(&ServerMsg::AuthError {
                    code: "JWT_EXPIRED",
                    message: "JWT expired",
                })
                .unwrap_or_default();
                try_send_msg(&conn, err);
                break;
            }
            _ = ping_tick.tick() => {
                if missed_pongs >= 2 {
                    warn!(
                        user_id = %user_id,
                        device_id = %device_id,
                        "Closing WS — missed pongs"
                    );
                    break;
                }
                let ping_json = serde_json::to_string(&ServerMsg::Ping).unwrap_or_default();
                try_send_msg(&conn, ping_json);
                missed_pongs += 1;
            }
            incoming = stream.next() => {
                match incoming {
                    Some(Ok(Message::Text(text))) => {
                        if !state.ws_rate_limiter.check(&rate_limit_key).await {
                            warn!(
                                user_id = %user_id,
                                device_id = %device_id,
                                "Dropping WS message — rate limit exceeded"
                            );
                            continue;
                        }
                        let msg: ClientMsg = match serde_json::from_str(text.as_str()) {
                            Ok(m) => m,
                            Err(e) => {
                                warn!(error = %e, "Malformed WS message from client");
                                continue;
                            }
                        };
                        match msg {
                            ClientMsg::RegisterDevice { .. } => {
                                warn!("Duplicate register_device on live connection — ignoring");
                            }
                            ClientMsg::SessionUpdate {
                                to_device_id, payload_b64, push_hint, push_title
                            } => {
                                route_session_update(
                                    &state, &user_id, &device_id,
                                    &to_device_id, &payload_b64,
                                    push_hint.as_deref(), push_title.as_deref(),
                                ).await;
                            }
                            ClientMsg::TerminateRequest { target_device_id } => {
                                handle_terminate_request(&state, &user_id, &target_device_id).await;
                            }
                            ClientMsg::ReAuth { new_jwt } => {
                                match validate_jwt_claims(&new_jwt, state.supabase_auth.as_ref()) {
                                    Ok(new_claims)
                                        if new_claims.user_id == user_id
                                            && new_claims.exp > now_unix_secs() =>
                                    {
                                        jwt_expiry
                                            .as_mut()
                                            .reset(expiry_instant_from_exp(new_claims.exp));
                                        let ok = serde_json::to_string(&ServerMsg::ReAuthOk)
                                            .unwrap_or_default();
                                        try_send_msg(&conn, ok);
                                    }
                                    Ok(new_claims) if new_claims.user_id != user_id => {
                                        warn!(
                                            current = %user_id,
                                            attempted = %new_claims.user_id,
                                            "re_auth with different user_id rejected"
                                        );
                                        let err = serde_json::to_string(&ServerMsg::ReAuthError {
                                            code: "ACCOUNT_MISMATCH",
                                        })
                                        .unwrap_or_default();
                                        try_send_msg(&conn, err);
                                        break;
                                    }
                                    Ok(_) => {
                                        warn!("re_auth with expired JWT rejected");
                                        let err = serde_json::to_string(&ServerMsg::ReAuthError {
                                            code: "JWT_EXPIRED",
                                        })
                                        .unwrap_or_default();
                                        try_send_msg(&conn, err);
                                        break;
                                    }
                                    Err(e) => {
                                        warn!(error = %e, "re_auth JWT validation failed");
                                        let err = serde_json::to_string(&ServerMsg::ReAuthError {
                                            code: "JWT_INVALID",
                                        })
                                        .unwrap_or_default();
                                        try_send_msg(&conn, err);
                                        break;
                                    }
                                }
                            }
                            ClientMsg::Pong => {
                                missed_pongs = 0;
                            }
                        }
                    }
                    Some(Ok(Message::Close(_))) | None => break,
                    Some(Err(e)) => {
                        warn!(error = %e, "WS read error");
                        break;
                    }
                    _ => {}
                }
            }
        }
    }

    // Cleanup: drop map ref and local conn so queued terminal frames can flush.
    state.remove_connection_if_same(&conn);
    drop(conn);
    if tokio::time::timeout(Duration::from_millis(200), &mut outbound_task)
        .await
        .is_err()
    {
        outbound_task.abort();
    }
    info!(
        user_id = %user_id,
        device_id = %device_id,
        total = state.connections.len(),
        "Device disconnected"
    );
}

async fn send<S>(sink: &mut S, msg: ServerMsg<'_>) -> Result<(), ()>
where
    S: SinkExt<Message> + Unpin,
{
    let json = serde_json::to_string(&msg).map_err(|_| ())?;
    sink.send(Message::Text(Utf8Bytes::from(json)))
        .await
        .map_err(|_| ())
}

async fn route_session_update(
    state: &RelayState,
    from_user_id: &str,
    from_device_id: &str,
    to_device_id: &str,
    payload_b64: &str,
    push_hint: Option<&str>,
    push_title: Option<&str>,
) {
    if !is_valid_device_id(to_device_id) {
        warn!(
            user_id = %from_user_id,
            to_device_id = %to_device_id,
            "Dropping session_update with invalid target device_id"
        );
        return;
    }
    let target = state.connection_for(from_user_id, to_device_id);
    match target {
        Some(conn) => {
            let envelope = serde_json::to_string(&ServerMsg::SessionUpdate {
                from_device_id,
                payload_b64,
            })
            .unwrap_or_default();
            try_send_msg(&conn, envelope);
        }
        None => {
            // Target offline — verify caller owns target device before pushing via OneSignal.
            match state.device_cache.get(from_user_id, to_device_id).await {
                Ok(Some(_)) => {
                    let title = push_title.unwrap_or("Session update");
                    let body = push_hint.unwrap_or("");
                    if !body.is_empty() {
                        crate::push::send_push_notification(state, title, body, Some(to_device_id))
                            .await;
                    }
                }
                Ok(None) => {
                    warn!(
                        user_id = %from_user_id,
                        to_device_id = %to_device_id,
                        "Blocking offline push — target device not owned by caller"
                    );
                }
                Err(e) => {
                    error!(error = %e, "Device cache lookup failed — blocking offline push");
                }
            }
        }
    }
}

async fn handle_terminate_request(state: &RelayState, user_id: &str, target_device_id: &str) {
    if !is_valid_device_id(target_device_id) {
        return;
    }
    // Always invalidate cache immediately so revoked devices cannot reconnect from stale cache.
    state.device_cache.invalidate(user_id, target_device_id);
    // A device can only request termination of devices owned by the SAME user.
    if let Some(target) = state.connection_for(user_id, target_device_id) {
        let msg = serde_json::to_string(&ServerMsg::DeviceRevoked {
            device_id: target_device_id,
            reason: "user_action",
        })
        .unwrap_or_default();
        try_send_msg(&target, msg);
        state.remove_connection_if_same(&target);
        target.revoke_notify.notify_one();
    }
}
