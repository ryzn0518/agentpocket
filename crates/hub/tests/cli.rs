use serde_json::Value;
use std::{
    fs,
    net::TcpListener,
    os::unix::fs::{symlink, MetadataExt, PermissionsExt},
    path::{Path, PathBuf},
    process::{Command, Output},
};

struct Home(tempfile::TempDir);
impl Home {
    fn new() -> Self {
        Self(tempfile::tempdir_in("/tmp").unwrap())
    }
    fn path(&self) -> &Path {
        self.0.path()
    }
    fn cli(&self, args: &[&str], ok: bool) -> Output {
        let out = Command::new(env!("CARGO_BIN_EXE_agentpocket-hub"))
            .env_clear()
            .env("HOME", self.path())
            .env("XDG_CONFIG_HOME", self.path().join("config"))
            .args(args)
            .output()
            .unwrap();
        assert_eq!(
            out.status.success(),
            ok,
            "{}",
            String::from_utf8_lossy(&out.stderr)
        );
        out
    }
    fn init(&self, extra: &[&str], ok: bool) -> Output {
        let mut args = vec![
            "init",
            "--profile",
            "demo",
            "--bind",
            "127.0.0.1",
            "--socket",
            "/tmp/sample.sock",
        ];
        args.extend_from_slice(extra);
        self.cli(&args, ok)
    }
    fn profile(&self) -> PathBuf {
        self.path().join(if cfg!(target_os = "linux") {
            "config/ccdriver-host/demo"
        } else {
            "Library/Application Support/CCDriver/host/demo"
        })
    }
}

#[test]
fn help_and_dry_run_do_not_write() {
    let h = Home::new();
    let text = String::from_utf8(h.cli(&["--help"], true).stdout).unwrap();
    for cmd in [
        "agentpocket-hub install",
        "agentpocket-hub pair",
        "agentpocket-hub update",
    ] {
        assert!(text.contains(cmd));
    }
    h.init(&["--dry-run"], true);
    assert_eq!(fs::read_dir(h.path()).unwrap().count(), 0);
}
#[test]
fn invalid_arguments_cannot_create_a_profile() {
    let h = Home::new();
    for extra in [
        ["--port", "0"],
        ["--port", "65536"],
        ["--profile", "other"],
        ["--token-file", "/no-such-fixture"],
        ["--rex-socket", "/tmp/missing"],
        ["--token", "wrong"],
    ] {
        h.init(&extra, false);
    }
    for name in ["../other", "a/b", "Uppercase", "--new"] {
        h.cli(
            &[
                "init",
                "--profile",
                name,
                "--bind",
                "127.0.0.1",
                "--socket",
                "/tmp/demo.sock",
            ],
            false,
        );
    }
    for address in ["0.0.0.0", "192.0.2.10", "127.0.0.2", "::1"] {
        h.cli(
            &["init", "--bind", address, "--socket", "/tmp/demo.sock"],
            false,
        );
    }
    assert!(!h.profile().exists());
}
#[test]
fn init_is_private_and_refuses_to_replace_credentials() {
    let h = Home::new();
    let out = h.init(&[], true);
    let profile = h.profile();
    let token = fs::read_to_string(profile.join("access-token")).unwrap();
    let cfg = fs::read_to_string(profile.join("config.json")).unwrap();
    assert_eq!(token.len(), 64);
    assert!(!cfg.contains(&token));
    assert!(!String::from_utf8_lossy(&out.stdout).contains(&token));
    let data: Value = serde_json::from_str(&cfg).unwrap();
    assert_eq!(
        data["runtime"],
        profile.join("agentpocket-hub").to_str().unwrap()
    );
    assert_eq!(data["desktopStatus"], true);
    assert!(data.get("node").is_none());
    for (name, mode) in [
        ("", 0o700),
        ("agentpocket-hub", 0o700),
        ("config.json", 0o600),
        ("access-token", 0o600),
    ] {
        assert_eq!(
            fs::metadata(profile.join(name)).unwrap().mode() & 0o777,
            mode
        );
    }
    h.init(&[], false);
    assert_eq!(
        fs::read_to_string(profile.join("access-token")).unwrap(),
        token
    );
    assert_eq!(
        fs::read_to_string(profile.join("config.json")).unwrap(),
        cfg
    );
    let out = h.cli(&["pair", "--profile", "demo"], false);
    assert!(out.stdout.is_empty());
    assert!(!String::from_utf8_lossy(&out.stderr).contains(&token));
}
#[test]
fn imports_only_a_private_file_and_refuses_symlinked_configuration() {
    let h = Home::new();
    let source = h.path().join("fixture");
    let link = h.path().join("link");
    let sample = "synthetic-credential-for-regression-tests";
    fs::write(&source, sample).unwrap();
    fs::set_permissions(&source, fs::Permissions::from_mode(0o644)).unwrap();
    h.init(&["--token-file", source.to_str().unwrap()], false);
    fs::set_permissions(&source, fs::Permissions::from_mode(0o600)).unwrap();
    symlink(&source, &link).unwrap();
    h.init(&["--token-file", link.to_str().unwrap()], false);
    h.init(&["--token-file", source.to_str().unwrap()], true);
    assert_eq!(
        fs::read_to_string(h.profile().join("access-token")).unwrap(),
        sample
    );
    let config = h.profile().join("config.json");
    let alias = h.path().join("config-alias");
    symlink(&config, &alias).unwrap();
    assert!(agentpocket_hub::Config::load(&alias).is_err());
    fs::set_permissions(&config, fs::Permissions::from_mode(0o644)).unwrap();
    assert!(agentpocket_hub::Config::load(&config).is_err());
}
#[test]
fn occupied_port_is_reported_before_installation() {
    let h = Home::new();
    let socket = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = socket.local_addr().unwrap().port().to_string();
    h.cli(
        &[
            "install",
            "--profile",
            "demo",
            "--bind",
            "127.0.0.1",
            "--port",
            &port,
            "--socket",
            "/tmp/sample.sock",
        ],
        false,
    );
    assert!(!h.profile().exists());
    assert!(socket.local_addr().is_ok());
}

#[cfg(target_os = "macos")]
#[test]
fn stopped_legacy_launch_agent_keeps_the_phone_pairing() {
    // All files are under a private fixture HOME. No launchctl job is registered.
    let h = Home::new();
    h.init(&["--port", "9876"], true);
    let dir = h.profile();
    let file = dir.join("config.json");
    let secret = fs::read(dir.join("access-token")).unwrap();
    let mut legacy: Value = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
    legacy.as_object_mut().unwrap().remove("desktopStatus");
    legacy["runtime"] = serde_json::json!(dir.join("releases/demo.cjs"));
    legacy["node"] = serde_json::json!("/tmp/fixture/bin/node");
    legacy["version"] = serde_json::json!("0.1.0");
    fs::write(&file, serde_json::to_vec(&legacy).unwrap()).unwrap();
    let plist = h
        .path()
        .join("Library/LaunchAgents/com.ccdriver.host.demo.plist");
    fs::create_dir_all(plist.parent().unwrap()).unwrap();
    let mut spec = serde_json::json!({
        "Label":"com.ccdriver.host.another",
        "ProgramArguments":[legacy["node"],legacy["runtime"],"serve","--config",file]
    });
    plist::to_file_xml(&plist, &spec).unwrap();
    fs::set_permissions(&plist, fs::Permissions::from_mode(0o600)).unwrap();
    h.cli(&["update", "--profile", "demo"], false);
    assert_eq!(
        serde_json::from_slice::<Value>(&fs::read(&file).unwrap()).unwrap(),
        legacy
    );
    spec["Label"] = serde_json::json!("com.ccdriver.host.demo");
    plist::to_file_xml(&plist, &spec).unwrap();
    h.cli(&["update", "--profile", "demo"], true);
    let result: Value = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
    let new_spec: Value = plist::from_file(plist).unwrap();
    assert_eq!(
        new_spec["ProgramArguments"],
        serde_json::json!([dir.join("agentpocket-hub"), "serve", "--config", file])
    );
    for key in ["bind", "port", "profile", "tokenFile", "socket", "bindMode"] {
        assert_eq!(result[key], legacy[key]);
    }
    assert_eq!(fs::read(dir.join("access-token")).unwrap(), secret);
    assert_eq!(result["desktopStatus"], true);
    assert!(result.get("node").is_none());
}
