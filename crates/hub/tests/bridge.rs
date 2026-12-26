use agentpocket_hub::{private, server::router, valid_profile, Config, Network};
use axum::{
    body::{to_bytes, Body},
    http::Request,
    Router,
};
use serde_json::{json, Value as V};
use std::{
    fs,
    os::unix::fs::PermissionsExt,
    sync::{Arc, Mutex},
};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    net::UnixListener,
};
use tower::ServiceExt;
const CODE: &str = include_str!("../../../protocol/fixtures/codex--terminal-input.txt");
const TOKEN: &str = "isolated-fixture-token-not-an-access-secret";
struct Fixture {
    _dir: tempfile::TempDir,
    app: Router,
    text: Arc<Mutex<String>>,
    calls: Arc<Mutex<Vec<V>>>,
    agent: V,
    id: String,
    task: tokio::task::JoinHandle<()>,
}
impl Drop for Fixture {
    fn drop(&mut self) {
        self.task.abort()
    }
}
async fn request(app: &Router, path: &str, body: V, auth: bool) -> (u16, V) {
    let mut b = Request::builder().uri(format!("/api/herdr/{path}"));
    if auth {
        b = b.header("Authorization", format!("Bearer {TOKEN}"))
    }
    let req = if body.is_null() {
        b.body(Body::empty())
    } else {
        b.method("POST")
            .header("Content-Type", "application/json")
            .body(Body::from(body.to_string()))
    }
    .unwrap();
    let res = app.clone().oneshot(req).await.unwrap();
    let status = res.status().as_u16();
    let bytes = to_bytes(res.into_body(), 4096000).await.unwrap();
    (status, serde_json::from_slice(&bytes).unwrap())
}
impl Fixture {
    async fn new() -> Self {
        let dir = tempfile::tempdir_in("/tmp").unwrap();
        let path = dir.path().join("test.sock");
        let token = dir.path().join("token");
        fs::write(&token, TOKEN).unwrap();
        fs::set_permissions(&token, fs::Permissions::from_mode(0o600)).unwrap();
        let cfg=serde_json::from_value::<Config>(json!({"format":1,"profile":"fixture","version":"1.0","bind":"127.0.0.1","port":8787,"socket":path,"runtime":"/tmp/example","tokenFile":token})).unwrap();
        let listener = UnixListener::bind(&path).unwrap();
        let text = Arc::new(Mutex::new(CODE.to_owned()));
        let calls = Arc::new(Mutex::new(vec![]));
        let log = calls.clone();
        let visible = text.clone();
        let task = tokio::spawn(async move {
            let term = json!({"address":"lab/t1","created_ms":1,"pid":2,"foreground":{"pid":3},"status":{"state":"blocked","app":"codex"},"state":"live","cwd":"/demo","labels":{},"turn":4,"status_ms":7});
            while let Ok((s, _)) = listener.accept().await {
                let mut reader = BufReader::new(s);
                let mut line = String::new();
                reader.read_line(&mut line).await.unwrap();
                let req: V = serde_json::from_str(&line).unwrap();
                let result = match req["method"].as_str().unwrap() {
                    "terminal.list" => {
                        json!({"terminals":[term],"machines":[{"name":"lab","state":"connected"}]})
                    }
                    "rpc.discover" => {
                        json!({"methods":[{"name":"terminal.put"},{"name":"file.read"}]})
                    }
                    "terminal.get" => term.clone(),
                    "events.subscribe" => json!({"seq":8,"terminals":[term]}),
                    "terminal.read" => json!({"text":visible.lock().unwrap().clone()}),
                    "file.read" => json!({"first":1,"last":1,"text":"hello","lines":1}),
                    "terminal.put" => {
                        log.lock().unwrap().push(req.clone());
                        json!({"bytes":3,"path":"/demo/test.txt"})
                    }
                    "terminal.keys" => {
                        log.lock().unwrap().push(req.clone());
                        json!({"turn":5})
                    }
                    method => panic!("unexpected {method}"),
                };
                reader
                    .get_mut()
                    .write_all(
                        format!(
                            "{}\n",
                            json!({"jsonrpc":"2.0","id":req["id"],"result":result})
                        )
                        .as_bytes(),
                    )
                    .await
                    .unwrap();
            }
        });
        let app = router(&cfg).unwrap();
        let (status, snap) = request(&app, "agents", V::Null, true).await;
        assert_eq!(status, 200);
        let agent = snap["agents"][0].clone();
        assert_eq!(agent["pane_id"], "lab/t1");
        let id = snap["gateway_id"].as_str().unwrap().into();
        Self {
            _dir: dir,
            app,
            text,
            calls,
            agent,
            id,
            task,
        }
    }
    fn target(&self) -> V {
        json!({"pane_id":self.agent["pane_id"],"terminal_id":self.agent["terminal_id"],"gateway_id":self.id})
    }
    fn path(&self, endpoint: &str) -> String {
        format!(
            "{endpoint}?pane_id=lab%2Ft1&terminal_id={}",
            self.agent["terminal_id"].as_str().unwrap()
        )
    }
    async fn get(&self, endpoint: &str) -> V {
        let (status, result) = request(&self.app, &self.path(endpoint), V::Null, true).await;
        assert_eq!(status, 200);
        result
    }
    async fn post(&self, p: &str, body: &V, expected: u16) -> V {
        let (status, result) = request(&self.app, p, body.clone(), true).await;
        assert_eq!(status, expected, "{result}");
        result
    }
}
#[tokio::test]
async fn identity_and_preview() {
    let f = Fixture::new().await;
    assert_eq!(request(&f.app, "agents", V::Null, false).await.0, 401);
    let h = f.get("health").await;
    assert_eq!(h["gateway_id"], f.id);
    assert_eq!(h["engine"], "rust");
    assert!(!h.to_string().contains(TOKEN));
    let preview = f
        .post(
            "previews",
            &json!({"gateway_id":f.id,"targets":[f.target()]}),
            200,
        )
        .await;
    assert_eq!(preview["frames"][0]["text"], CODE);
    assert!(preview["frames"][0].get("dialog").is_none());
    assert_eq!(
        request(
            &f.app,
            "output?pane_id=lab%2Ft1&terminal_id=stale",
            V::Null,
            true
        )
        .await
        .0,
        409
    )
}
#[tokio::test]
async fn stale_and_duplicate_answers() {
    let f = Fixture::new().await;
    let dialog = &f.get("output").await["dialog"];
    assert_eq!(dialog["family"], "permission");
    let mut body = f.target();
    body["dialog_id"] = dialog["id"].clone();
    body["option_id"] = json!("0");
    body["request_id"] = json!("req1");
    *f.text.lock().unwrap() = CODE.replace("git status", "git log");
    f.post("answer", &body, 409).await;
    assert!(f.calls.lock().unwrap().is_empty());
    *f.text.lock().unwrap() = CODE.to_owned();
    body["request_id"] = json!("req2");
    let (first, retry) = tokio::join!(f.post("answer", &body, 200), f.post("answer", &body, 200));
    assert_eq!(first["submitted"], true);
    assert_eq!(retry, first);
    body["request_id"] = json!("req3");
    f.post("answer", &body, 409).await;
    let log = f.calls.lock().unwrap();
    assert_eq!(log.len(), 1);
    assert_eq!(log[0]["params"]["keys"], json!(["y"]));
}
#[tokio::test]
async fn upload_retries_and_scope() {
    let f = Fixture::new().await;
    let mut data = f.target();
    data["name"] = json!("../escape");
    data["size"] = json!(3);
    data["upload_id"] = json!("a");
    f.post("uploads/begin", &data, 400).await;
    data["name"] = json!("test.txt");
    f.post("uploads/begin", &data, 200).await;
    data["offset"] = json!(0);
    data["data"] = json!("YWJj");
    for _ in 0..2 {
        assert_eq!(f.post("uploads/chunk", &data, 200).await["received"], 3)
    }
    data["data"] = json!("YWJk");
    f.post("uploads/chunk", &data, 409).await;
    for _ in 0..2 {
        assert_eq!(
            f.post("uploads/finish", &data, 200).await["path"],
            "/demo/test.txt"
        )
    }
    assert_eq!(f.calls.lock().unwrap().len(), 1);
    data["pane_id"] = json!("lab/t2");
    f.post("uploads/finish", &data, 409).await;
}
#[tokio::test]
async fn file_scope() {
    let f = Fixture::new().await;
    *f.text.lock().unwrap() = "read ./demo.txt".into();
    let listing = f.get("files").await;
    assert_eq!(listing["files"][0]["path"], "/demo/demo.txt");
    let mut data = f.target();
    data["file_id"] = listing["files"][0]["id"].clone();
    assert_eq!(f.post("files/read", &data, 200).await["text"], "hello");
    *f.text.lock().unwrap() = "no files".into();
    f.post("files/read", &data, 409).await;
}
#[test]
fn bind_and_profile() {
    assert!(private("100.80.10.20".parse().unwrap()));
    assert!(!private("0.0.0.0".parse().unwrap()));
    assert!(!valid_profile("../config"));
    let net =
        Network::parse("NetBird IP: 100.80.10.20/16\nProfile: studio\nManagement: Connected\n")
            .unwrap();
    let cfg=serde_json::from_value::<Config>(json!({"format":1,"profile":"demo","version":"1","bind":"100.80.10.21","port":8787,"runtime":"/tmp/example","tokenFile":"/tmp/key","bindMode":"auto","netbirdProfile":"work"})).unwrap();
    assert!(cfg.address(Some(&net), None).is_err());
}
#[tokio::test]
async fn menu_navigation_is_not_confirmation_and_cannot_be_replayed() {
    let f = Fixture::new().await;
    *f.text.lock().unwrap()="Select tools\n\n❯ [x] Read files\n  [ ] Search files\n\n↑/↓ to navigate · Space to toggle · Enter to apply · Esc to cancel".into();
    let menu = &f.get("output").await["menu"];
    assert_eq!(menu["kind"], "multi-select");
    let mut body = f.target();
    body["menu_id"] = menu["id"].clone();
    body["request_id"] = json!("select");
    body["choice"] = json!({"option_id":"1"});
    f.post("menu", &body, 200).await;
    body["request_id"] = json!("another");
    f.post("menu", &body, 409).await;
    assert_eq!(
        f.calls.lock().unwrap()[0]["params"]["keys"],
        json!(["down"])
    );
    *f.text.lock().unwrap() = "no menu".into();
    assert!(f.get("output").await["menu"].is_null());
}
#[tokio::test]
async fn events_have_no_session_payload() {
    let f = Fixture::new().await;
    let (status, notice) = request(&f.app, "events?cursor=1", V::Null, true).await;
    assert_eq!(status, 200);
    assert_eq!(
        notice,
        json!({"gateway_id":f.id,"cursor":"8","connected":true,"changed":true})
    );
}
#[tokio::test]
async fn persistent_rule_needs_the_exact_confirmation() {
    let f = Fixture::new().await;
    *f.text.lock().unwrap() =
        include_str!("../../../protocol/fixtures/codex--v0156-approval-patch.txt").into();
    let d = &f.get("output").await["dialog"];
    assert_eq!(d["rules"][0]["id"], "2");
    let mut v = f.target();
    v["dialog_id"] = d["id"].clone();
    v["option_id"] = json!("2");
    v["request_id"] = json!("bad-rule");
    f.post("answer", &v, 409).await;
    v["confirmed_rule"] = d["rules"][0]["label"].clone();
    v["request_id"] = json!("confirmed");
    f.post("answer", &v, 200).await;
    assert_eq!(f.calls.lock().unwrap()[0]["params"]["keys"], json!(["a"]));
}
#[tokio::test]
async fn rex_isolated_cli() {
    let dir = tempfile::tempdir_in("/tmp").unwrap();
    let token = dir.path().join("access-token");
    let binary = dir.path().join("fixture");
    fs::write(&token, TOKEN).unwrap();
    fs::set_permissions(&token, fs::Permissions::from_mode(0o600)).unwrap();
    fs::write(&binary,r#"#!/bin/sh
set -eu
test "$1" = "--autostart=false"
test "$3" = "-S"
shift 4
case "$1" in
ls) echo '{"sessions":[{"session_id":"session:00000000-0000-4000-8000-000000000001","label":"example"}]}' ;;
window) echo '{"windows":[{"layers":[{"blocks":[{"block_id":"block:00000000-0000-4000-8000-000000000002","creator_name":"com.superlogical.terminal"}]}]}]}' ;;
block) case "$5" in
 process) echo '{"child":{"pid":45,"argv0":"example"}}' ;;
 program_status) echo '{"records":[{"owner":{"pid":45},"app":"codex","state":"idle"}]}' ;;
 size) echo '{"rows":10}' ;;
 format) echo '{"content":"example","eof":true}' ;;
 *) exit 1;; esac ;;
send) test "$(cat)" = "hello" ;;
send-key) test "$5" = "enter" ;;
*) exit 1;; esac
"#).unwrap();
    fs::set_permissions(&binary, fs::Permissions::from_mode(0o700)).unwrap();
    let cfg=serde_json::from_value::<Config>(json!({"format":1,"profile":"test","version":"1","runtime":"/tmp/fixture","port":9000,"bind":"127.0.0.1","rexBin":binary,"rexSocket":dir.path().join("demo.sock"),"tokenFile":token})).unwrap();
    let app = router(&cfg).unwrap();
    let (status, snap) = request(&app, "agents", V::Null, true).await;
    assert_eq!(status, 200);
    let a = &snap["agents"][0];
    assert_eq!(a["backend"], "rex");
    let view = format!(
        "output?pane_id={}&terminal_id={}",
        a["pane_id"].as_str().unwrap(),
        a["terminal_id"].as_str().unwrap()
    );
    assert_eq!(
        request(&app, &view, V::Null, true).await.1["text"],
        "example"
    );
    let body = json!({"gateway_id":snap["gateway_id"],"pane_id":a["pane_id"],"terminal_id":a["terminal_id"],"text":"hello","request_id":"r1"});
    assert_eq!(request(&app, "prompt", body, true).await.0, 200);
}

fn monitored_config(dir: &std::path::Path) -> Config {
    let token = dir.join("token");
    fs::write(&token, TOKEN).unwrap();
    fs::set_permissions(&token, fs::Permissions::from_mode(0o600)).unwrap();
    serde_json::from_value(json!({
        "format":1,"profile":"lab","version":"1.0","bind":"127.0.0.1","port":8787,
        "socket":dir.join("test.sock"),"runtime":dir.join("example"),
        "tokenFile":token, "desktopStatus":true
    }))
    .unwrap()
}
#[tokio::test]
async fn private_monitor_verifies_process_address_and_token() {
    use agentpocket_hub::server::{endpoints, monitor};
    let f = Fixture::new().await;
    let dir = f._dir.path();
    fs::set_permissions(dir, fs::Permissions::from_mode(0o700)).unwrap();
    let cfg = monitored_config(dir);
    let addr = (cfg.bind, cfg.port).into();
    let (api, m) = endpoints(&cfg).unwrap();
    let listener = m.bind(addr).unwrap();
    let task = tokio::spawn(listener.run());
    let probe = |pid, addr, summary| {
        let c = cfg.clone();
        tokio::task::spawn_blocking(move || monitor::query(&c, addr, pid, summary))
    };
    let pid = std::process::id();
    assert_eq!(
        fs::metadata(dir.join(".ap.sock"))
            .unwrap()
            .permissions()
            .mode()
            & 0o777,
        0o600
    );
    assert_eq!(request(&api, "health", V::Null, false).await.0, 401);
    let initial = probe(pid, addr, false).await.unwrap().unwrap();
    assert!(initial["lastClientSeconds"].is_null());
    assert!(initial.get("stats").is_none());
    assert_eq!(request(&api, "health", V::Null, true).await.0, 200);
    let summary = probe(pid, addr, true).await.unwrap().unwrap();
    assert!(summary["lastClientSeconds"].is_number());
    assert_eq!(summary["stats"]["blocked"], 1);
    for private in [TOKEN, "lab/t1", "codex", "/demo", "git status"] {
        assert!(!summary.to_string().contains(private));
    }
    assert!(probe(pid + 1, addr, false).await.unwrap().is_err());
    assert!(probe(pid, (cfg.bind, 8790).into(), false)
        .await
        .unwrap()
        .is_err());
    fs::write(&cfg.token_file, "a-different-synthetic-test-credential").unwrap();
    assert!(probe(pid, addr, false).await.unwrap().is_err());
    task.abort();
    let _ = task.await;
    assert!(!dir.join(".ap.sock").try_exists().unwrap());
    let restarted = endpoints(&cfg).unwrap().1.bind(addr).unwrap();
    drop(restarted);
    assert!(!dir.join(".ap.sock").try_exists().unwrap());
}
#[tokio::test]
async fn monitor_never_replaces_an_unrelated_file_or_listener() {
    use agentpocket_hub::server::endpoints;
    let dir = tempfile::tempdir_in("/tmp").unwrap();
    let cfg = monitored_config(dir.path());
    let addr = (cfg.bind, cfg.port).into();
    let status = dir.path().join(".ap.sock");
    fs::set_permissions(dir.path(), fs::Permissions::from_mode(0o755)).unwrap();
    assert!(endpoints(&cfg).unwrap().1.bind(addr).is_err());
    fs::set_permissions(dir.path(), fs::Permissions::from_mode(0o700)).unwrap();
    fs::write(&status, b"fixture").unwrap();
    assert!(endpoints(&cfg).unwrap().1.bind(addr).is_err());
    assert_eq!(fs::read(&status).unwrap(), b"fixture");
    fs::remove_file(&status).unwrap();
    let first = endpoints(&cfg).unwrap().1.bind(addr).unwrap();
    assert!(endpoints(&cfg).unwrap().1.bind(addr).is_err());
    drop(first);
    assert!(!status.try_exists().unwrap());
}

#[tokio::test]
async fn monitor_shutdown_preserves_replacements_at_the_same_path() {
    use agentpocket_hub::server::endpoints;
    let dir = tempfile::tempdir_in("/tmp").unwrap();
    fs::set_permissions(dir.path(), fs::Permissions::from_mode(0o700)).unwrap();
    let cfg = monitored_config(dir.path());
    let addr = (cfg.bind, cfg.port).into();
    let status = dir.path().join(".ap.sock");
    let bind = || endpoints(&cfg).unwrap().1.bind(addr).unwrap();

    let old = bind();
    fs::remove_file(&status).unwrap();
    let replacement = bind();
    drop(old);
    let _client = tokio::net::UnixStream::connect(&status).await.unwrap();
    drop(replacement);
    assert!(!status.try_exists().unwrap());

    let old = bind();
    fs::remove_file(&status).unwrap();
    fs::write(&status, b"keep me").unwrap();
    drop(old);
    assert_eq!(fs::read(status).unwrap(), b"keep me");
}
