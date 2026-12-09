// Re-run environment-sensitive tests with overrides applied at process creation.
pub fn command() -> Option<std::process::Command> {
    const CHILD: &str = "CLAUDE_VIEW_TEST_ENV_CHILD";
    let thread = std::thread::current();
    let test = thread.name().expect("test thread has a libtest name");
    if std::env::var(CHILD).as_deref() == Ok(test) {
        return None;
    }
    let mut command = std::process::Command::new(std::env::current_exe().unwrap());
    command
        .args(["--exact", test, "--nocapture"])
        .env(CHILD, test);
    Some(command)
}

pub fn run(mut command: std::process::Command) {
    let output = command.output().expect("start isolated test");
    let stdout = String::from_utf8_lossy(&output.stdout);
    assert!(
        output.status.success() && stdout.contains("1 passed;"),
        "{command:?}: {}\n{stdout}\n{}",
        output.status,
        String::from_utf8_lossy(&output.stderr)
    );
}
