use super::*;

#[test]
fn redacts_and_bounds_untrusted_tool_names() {
    let tmp = fixture_home();
    let workflows = session_dir(tmp.path()).join("workflows");
    let run_dir = session_dir(tmp.path())
        .join("subagents")
        .join("workflows")
        .join("wf_tool_names");
    fs::create_dir_all(&workflows).unwrap();
    fs::create_dir_all(&run_dir).unwrap();
    fs::write(
        workflows.join("wf_tool_names.json"),
        serde_json::json!({
            "runId": "wf_tool_names",
            "workflowProgress": [{
                "type": "workflow_agent",
                "agentId": "abc",
                "state": "completed"
            }]
        })
        .to_string(),
    )
    .unwrap();
    let hostile_name = format!("Bash API_TOKEN=supersecretvalue123 {}", "x".repeat(400));
    fs::write(
        run_dir.join("agent-abc.jsonl"),
        [
            serde_json::json!({
                "type": "assistant",
                "message": {
                    "role": "assistant",
                    "content": [{
                        "type": "tool_use",
                        "id": "toolu_hostile",
                        "name": hostile_name,
                        "input": {"command": "echo ok"}
                    }]
                }
            })
            .to_string(),
            serde_json::json!({
                "type": "user",
                "message": {
                    "role": "user",
                    "content": [{
                        "type": "tool_result",
                        "tool_use_id": "toolu_hostile",
                        "content": "ok"
                    }]
                }
            })
            .to_string(),
        ]
        .join("\n"),
    )
    .unwrap();

    let agent = get_workflow_agent(tmp.path(), "sess-1", "wf_tool_names", "abc")
        .unwrap()
        .unwrap();
    let tool_use = &agent.events[0];
    assert_eq!(tool_use.kind, "tool_use");
    assert_eq!(tool_use.tool_names.len(), 1);
    assert!(
        tool_use.tool_names[0].len() <= 80,
        "tool name was not bounded: {} chars",
        tool_use.tool_names[0].len()
    );
    assert!(
        !tool_use.tool_names[0].contains("supersecretvalue123"),
        "tool name leaked a secret: {}",
        tool_use.tool_names[0]
    );
    assert!(
        !tool_use.preview.contains("supersecretvalue123"),
        "tool preview leaked a secret: {}",
        tool_use.preview
    );
    let tool_result = &agent.events[1];
    assert!(
        !tool_result.tool_names[0].contains("supersecretvalue123"),
        "tool result name leaked a secret: {}",
        tool_result.tool_names[0]
    );
}

#[test]
fn redacts_cli_secret_flags_before_tool_input_truncation() {
    let tmp = fixture_home();
    let workflows = session_dir(tmp.path()).join("workflows");
    let run_dir = session_dir(tmp.path())
        .join("subagents")
        .join("workflows")
        .join("wf_long_command");
    fs::create_dir_all(&workflows).unwrap();
    fs::create_dir_all(&run_dir).unwrap();
    fs::write(
        workflows.join("wf_long_command.json"),
        serde_json::json!({
            "runId": "wf_long_command",
            "workflowProgress": [{
                "type": "workflow_agent",
                "agentId": "abc",
                "state": "completed"
            }]
        })
        .to_string(),
    )
    .unwrap();
    let command = format!(
        "python3 /repo/scripts/run.py {} --api-token abcdefghijklmnopqrstuvwxyz",
        "x".repeat(1156)
    );
    fs::write(
        run_dir.join("agent-abc.jsonl"),
        serde_json::json!({
            "type": "assistant",
            "message": {
                "role": "assistant",
                "content": [{
                    "type": "tool_use",
                    "id": "toolu_bash",
                    "name": "Bash",
                    "input": {"command": command}
                }]
            }
        })
        .to_string(),
    )
    .unwrap();

    let agent = get_workflow_agent(tmp.path(), "sess-1", "wf_long_command", "abc")
        .unwrap()
        .unwrap();
    let preview = agent.events[0].tool_input_preview.as_deref().unwrap();
    assert!(
        !preview.contains("abcdef"),
        "tool input leaked CLI token prefix across truncation boundary: {preview}"
    );
    assert!(
        !preview.contains("--api-token ab"),
        "tool input leaked an unredacted token flag: {preview}"
    );
}

#[test]
fn hostile_phase_index_does_not_allocate_unbounded() {
    let tmp = fixture_home();
    let workflows = session_dir(tmp.path()).join("workflows");
    fs::create_dir_all(&workflows).unwrap();
    fs::write(
        workflows.join("wf_phases.json"),
        serde_json::json!({
            "runId": "wf_phases",
            "workflowName": "Phases",
            "status": "running",
            "workflowProgress": [{
                "type": "workflow_agent",
                "agentId": "abc",
                "state": "running",
                "phaseIndex": 4_000_000_000u64
            }]
        })
        .to_string(),
    )
    .unwrap();

    let detail = get_workflow_run(tmp.path(), "sess-1", "wf_phases")
        .unwrap()
        .unwrap();
    assert!(
        detail.phases.len() <= MAX_SYNTH_PHASES,
        "phase synthesis was not capped: {}",
        detail.phases.len()
    );
}

#[test]
fn claude_home_entries_keep_sensitive_dirs_metadata_only() {
    let tmp = fixture_home();
    fs::create_dir_all(tmp.path().join("session-env").join("abc")).unwrap();
    fs::write(
        tmp.path().join("session-env").join("abc").join("env.json"),
        r#"{"TOKEN":"secret"}"#,
    )
    .unwrap();
    fs::create_dir_all(tmp.path().join("hooks")).unwrap();
    fs::write(tmp.path().join("hooks").join("stop.sh"), "echo stop").unwrap();
    fs::write(
        tmp.path().join("hooks").join("secret.sh"),
        "API_TOKEN=super-secret",
    )
    .unwrap();

    let entries = scan_claude_home_entries(tmp.path());
    let session_env = entries
        .iter()
        .find(|entry| entry.kind == "session-env")
        .unwrap();
    assert!(session_env.metadata_only);
    assert_eq!(session_env.preview, None);
    let hook = entries
        .iter()
        .find(|entry| entry.name == "stop.sh")
        .unwrap();
    assert_eq!(hook.preview.as_deref(), Some("echo stop"));
    let secret_hook = entries
        .iter()
        .find(|entry| entry.name == "secret.sh")
        .unwrap();
    assert_eq!(secret_hook.preview.as_deref(), Some("API_TOKEN=[redacted]"));
}

#[test]
fn structured_failed_tool_preserves_error_status() {
    let tmp = fixture_home();
    let file = tmp.path().join("agent-errors.jsonl");
    for content in ["exit 1", ""] {
        let rows = [
            serde_json::json!({"type":"assistant","message":{"role":"assistant","content":[{"type":"tool_use","id":"t1","name":"Bash","input":{"command":"false"}}]}}),
            serde_json::json!({"type":"user","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"t1","is_error":true,"content":content}]}}),
        ];
        fs::write(
            &file,
            rows.iter()
                .map(serde_json::Value::to_string)
                .collect::<Vec<_>>()
                .join("\n"),
        )
        .unwrap();
        let events = super::agents::read_agent_events(&file);
        assert_eq!(events.len(), 2);
        assert_eq!(events[1].is_error, Some(true));
        assert_eq!(events[1].tool_names, vec!["Bash"]);
    }
}
