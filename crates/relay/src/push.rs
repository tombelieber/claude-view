//! OneSignal push notification helper.
//!
//! The relay's only push responsibility is firing notifications when
//! `session_update` arrives for a device that is offline (after verifying
//! device ownership via `DeviceCache`). Mobile apps register their OneSignal
//! `player_id → device_id` alias directly with OneSignal during onboarding.

use tracing::warn;

use crate::state::RelayState;

/// Send a push notification via OneSignal REST API.
///
/// If `target_device_id` is Some, targets that specific device by external_id alias.
/// If None, sends to all subscribed users (unused but kept for future broadcast).
pub async fn send_push_notification(
    state: &RelayState,
    title: &str,
    body: &str,
    target_device_id: Option<&str>,
) {
    let (app_id, api_key, client) = match (
        &state.onesignal_app_id,
        &state.onesignal_rest_api_key,
        &state.onesignal_http,
    ) {
        (Some(a), Some(k), Some(c)) => (a.as_str(), k.as_str(), c.clone()),
        _ => return,
    };

    let mut payload = serde_json::json!({
        "app_id": app_id,
        "headings": { "en": title },
        "contents": { "en": body },
    });

    if let Some(did) = target_device_id {
        payload["include_aliases"] = serde_json::json!({ "external_id": [did] });
        payload["target_channel"] = serde_json::json!("push");
    } else {
        payload["included_segments"] = serde_json::json!(["Subscribed Users"]);
    }

    match client
        .post("https://api.onesignal.com/api/v1/notifications")
        .header("Authorization", format!("Basic {api_key}"))
        .header("Content-Type", "application/json")
        .json(&payload)
        .send()
        .await
    {
        Ok(resp) if !resp.status().is_success() => {
            let status = resp.status();
            let resp_body = match resp.text().await {
                Ok(b) => b,
                Err(e) => {
                    tracing::error!(error = %e, "failed to read push notification response body");
                    String::new()
                }
            };
            warn!("OneSignal push failed ({status}): {resp_body}");
        }
        Err(e) => {
            warn!("OneSignal push request error: {e}");
        }
        _ => {}
    }

    // PostHog: track push notification sent (best-effort).
    if let (Some(ph_client), Some(api_key)) = (&state.posthog_http, &state.posthog_api_key) {
        let ph_client = ph_client.clone();
        let api_key = api_key.clone();
        tokio::spawn(async move {
            crate::posthog::track(
                &ph_client,
                &api_key,
                "push_notification_sent",
                "relay_server",
                serde_json::json!({}),
            )
            .await;
        });
    }
}
