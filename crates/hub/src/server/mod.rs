use crate::Config;
use axum::{
    body::Body,
    extract::{DefaultBodyLimit, Path, Query, Request, State},
    http::{header, StatusCode},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value as V};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet},
    sync::Arc,
    time::Duration,
};
use subtle::ConstantTimeEq;
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    net::UnixStream,
    sync::{Mutex, Semaphore},
    time::timeout,
};
use uuid::Uuid;
mod dialogs;
mod events;
mod files;
mod menu;
pub mod monitor;
mod rex;
mod stream;
#[cfg(target_os = "macos")]
pub mod workspace;

#[derive(Debug, Clone, Copy)]
struct Fail(u16, &'static str, bool);
const BAD: Fail = Fail(400, "请求参数不正确", true);
const STALE: Fail = Fail(409, "目标已经发生变化，请刷新后重试", true);
const DOWN: Fail = Fail(502, "终端服务不可用，请在电脑检查连接", true);
const UNCERTAIN: Fail = Fail(502, "操作结果未确认，请核对终端后再操作", false);
const BUSY: Fail = Fail(429, "请求过多，请稍后重试", true);
type R<T> = Result<T, Fail>;
impl IntoResponse for Fail {
    fn into_response(self) -> Response {
        let mut v = json!({"error":self.1});
        if self.2 {
            v["submitted"] = false.into()
        }
        (StatusCode::from_u16(self.0).unwrap(), Json(v)).into_response()
    }
}
pub(super) fn hash(v: &V) -> String {
    format!("{:x}", Sha256::digest(v.to_string()))
}
#[derive(Clone, Deserialize, Serialize, PartialEq, Eq)]
struct Target {
    pane_id: String,
    terminal_id: String,
}
struct Service {
    cfg: Config,
    id: String,
    auth: [u8; 32],
    last_client: std::sync::Mutex<Option<std::time::Instant>>,
    events: Semaphore,
    menus: Mutex<HashMap<String, (String, String)>>,
    streams: Semaphore,
    downloads: Semaphore,
    reads: Semaphore,
    writes: Arc<Mutex<Writes>>,
    uploads: Mutex<files::Uploads>,
    rex_names: Mutex<HashMap<String, String>>,
}
#[derive(Default)]
struct Writes {
    history: HashMap<String, (String, R<()>)>,
    answered: HashSet<String>,
}
type App = Arc<Service>;
pub fn router(cfg: &Config) -> crate::Result<Router> {
    Ok(endpoints(cfg)?.0)
}
pub fn endpoints(cfg: &Config) -> crate::Result<(Router, monitor::Monitor)> {
    let auth = Sha256::digest(format!("Bearer {}", cfg.token()?)).into();
    let app = Arc::new(Service {
        cfg: cfg.clone(),
        id: Uuid::new_v4().to_string(),
        auth,
        last_client: std::sync::Mutex::new(None),
        events: Semaphore::new(4),
        menus: Mutex::default(),
        streams: Semaphore::new(8),
        downloads: Semaphore::new(2),
        reads: Semaphore::new(16),
        writes: Arc::default(),
        uploads: Mutex::default(),
        rex_names: Mutex::default(),
    });
    let api = Router::new()
        .route("/health", get(health))
        .route("/agents", get(snapshot))
        .route("/events", get(events::events))
        .route("/output", get(output))
        .route("/previews", post(previews))
        .route("/screen-stream", get(stream::screen_stream))
        .route("/files", get(files::list))
        .route("/files/read", post(files::read))
        .route("/files/image", post(files::image))
        .route(
            "/uploads/{op}",
            post(files::upload).layer(DefaultBodyLimit::max(300_000)),
        )
        .route("/{op}", post(write).layer(DefaultBodyLimit::max(32768)));
    let api = Router::new()
        .nest("/api/herdr", api)
        .layer(middleware::from_fn_with_state(app.clone(), authorize))
        .with_state(app.clone());
    Ok((api, monitor::Monitor(app)))
}
async fn authorize(State(s): State<App>, req: Request, next: Next) -> Response {
    let ok = req
        .headers()
        .get(header::AUTHORIZATION)
        .is_some_and(|v| bool::from(s.auth.ct_eq(&Sha256::digest(v.as_bytes()))));
    if !ok {
        return Fail(401, "访问令牌不正确", true).into_response();
    }
    if let Ok(mut last) = s.last_client.lock() {
        *last = Some(std::time::Instant::now());
    }
    let Ok(_permit) = s.reads.try_acquire() else {
        return BUSY.into_response();
    };
    let mut reply = next.run(req).await;
    reply
        .headers_mut()
        .insert(header::CACHE_CONTROL, "no-store".parse().unwrap());
    reply
}
async fn health(State(s): State<App>) -> Json<V> {
    Json(
        json!({"service":"ccdriver-host","protocol":"t3-herdr-v1","gateway_id":s.id,"engine":"rust","version":env!("CARGO_PKG_VERSION"),"release":s.cfg.runtime.file_name().and_then(|p|p.to_str())}),
    )
}
fn status(value: &V) -> &'static str {
    match value.as_str() {
        Some("working") => "working",
        Some("blocked" | "error") => "blocked",
        Some("idle") => "idle",
        Some("done") => "done",
        _ => "unknown",
    }
}
fn project(t: &V) -> R<V> {
    if t["state"] != "live" || !t["address"].is_string() || !t["created_ms"].is_number() {
        return Err(STALE);
    }
    let agent = &t["status"]["app"];
    let id = hash(&json!([
        t["address"],
        t["created_ms"],
        t["pid"],
        t["foreground"]["pid"],
        agent
    ]));
    Ok(
        json!({"pane_id":t["address"],"terminal_id":id,"name":t["name"].as_str().or(t["labels"]["where"].as_str()),"agent":agent.as_str(),"title":t["title"].as_str(),"agent_status":status(&t["status"]["state"]),"backend":"herdr"}),
    )
}
impl Service {
    async fn rpc(&self, method: &str, params: V) -> R<V> {
        let socket = self.cfg.socket.as_ref().ok_or(STALE)?;
        let mutating = matches!(method, "terminal.send" | "terminal.keys" | "terminal.put");
        let err = if mutating { UNCERTAIN } else { DOWN };
        let limit = if matches!(method, "file.read" | "machine.exec") {
            52 * 1024 * 1024
        } else {
            2 * 1024 * 1024
        };
        let secs = match method {
            "terminal.send" | "terminal.put" => 75,
            "terminal.list" => 4,
            "rpc.discover" => 2,
            "machine.exec" => 23,
            _ => 12,
        };
        timeout(Duration::from_secs(secs), async {
            let mut sock = UnixStream::connect(socket).await.map_err(|_| DOWN)?;
            let id = Uuid::new_v4().to_string();
            let mut req =
                json!({"jsonrpc":"2.0","id":id,"method":method,"params":params}).to_string();
            req.push('\n');
            sock.write_all(req.as_bytes()).await.map_err(|_| err)?;
            let mut bytes = Vec::new();
            BufReader::new(sock.take(limit))
                .read_until(b'\n', &mut bytes)
                .await
                .map_err(|_| err)?;
            if bytes.last() != Some(&b'\n') {
                return Err(err);
            }
            let mut reply: V = serde_json::from_slice(&bytes).map_err(|_| err)?;
            if reply["jsonrpc"] != "2.0"
                || reply["id"] != id
                || !reply["error"].is_null()
                || reply.get("result").is_none()
            {
                return Err(err);
            }
            Ok(reply["result"].take())
        })
        .await
        .map_err(|_| err)?
    }
    fn verify_hub(&self, v: &V) -> R<()> {
        if v["gateway_id"] != self.id {
            return Err(STALE);
        }
        Ok(())
    }
    async fn current(&self, t: &Target) -> R<V> {
        if rex::block(&t.pane_id) {
            return Err(STALE);
        }
        let raw = self
            .rpc("terminal.get", json!({"terminal":t.pane_id}))
            .await?;
        let p = project(&raw)?;
        if p["pane_id"] != t.pane_id || p["terminal_id"] != t.terminal_id {
            return Err(STALE);
        }
        Ok(raw)
    }
    async fn capture(&self, t: &Target, lines: u32) -> R<String> {
        let mut result = self
            .rpc("terminal.read", json!({"terminal":t.pane_id,"lines":lines}))
            .await?;
        if let V::String(text) = result["text"].take() {
            Ok(text)
        } else {
            Err(DOWN)
        }
    }
    // Use the same verification path for display and submission. A failed
    // lookback leaves the original screen available for manual use.
    async fn live_screen(&self, t: &Target, raw: &V) -> R<String> {
        let live = self.capture(t, 0).await?;
        if !dialogs::needs_input_title(raw, &live) {
            return Ok(live);
        }
        let Ok(Ok(extended)) = timeout(Duration::from_millis(800), self.capture(t, 128)).await
        else {
            return Ok(live);
        };
        let Some(full) = dialogs::with_input_title(&live, &extended) else {
            return Ok(live);
        };
        if dialogs::parse(t, raw, &full).is_none() {
            return Ok(live);
        }
        let checked = self.capture(t, 0).await?;
        Ok(if checked == live { full } else { checked })
    }
    async fn screen(&self, t: &Target, lines: u32) -> R<V> {
        if lines > 1000 {
            return Err(BAD);
        }
        if rex::block(&t.pane_id) {
            return Ok(json!({"text":self.rex_read(t,lines).await?}));
        }
        let before = self.current(t).await?;
        let text = if lines == 0 {
            self.live_screen(t, &before).await?
        } else {
            self.capture(t, lines).await?
        };
        let after = self.current(t).await?;
        let mut out = json!({});
        if lines == 0
            && before["turn"] == after["turn"]
            && before["status_ms"] == after["status_ms"]
        {
            if let Some(dialog) = dialogs::parse(t, &after, &text) {
                out["dialog"] = dialog.wire
            } else if let Some(menu) = self.menu(t, &after, &text).await {
                out["menu"] = menu.wire
            }
        }
        out["text"] = text.into();
        Ok(out)
    }
}
async fn snapshot(State(s): State<App>) -> R<Json<V>> {
    let (core, rx, features) = tokio::join!(
        s.rpc("terminal.list", json!({})),
        timeout(Duration::from_secs(4), s.rex_list()),
        s.rpc("rpc.discover", json!({}))
    );
    let methods = features.unwrap_or_default();
    let has = |name: &str| {
        methods["methods"]
            .as_array()
            .is_some_and(|v| v.iter().any(|m| m["name"] == name))
    };
    let mut agents = vec![];
    let mut machines = vec![];
    let mut offline = vec![];
    let mut caps = vec![
        "terminal-input-v1",
        "terminal-history-v1",
        "screen-stream-v1",
    ];
    if let Ok(v) = core {
        for raw in v["terminals"].as_array().ok_or(DOWN)? {
            if raw["state"] == "live" {
                agents.push(project(raw)?);
            }
        }
        for m in v["machines"].as_array().ok_or(DOWN)? {
            machines.push(json!({"name":m["name"],"state":m["state"],"why":m["why"]}));
        }
        caps.push("touch-dialog-v1");
        caps.push("terminal-menu-v1");
        caps.push("terminal-menu-apply-v1");
        if has("events.subscribe") {
            caps.push("terminal-events-v1")
        }
        for (method, cap) in [
            ("file.read", "terminal-text-files-v1"),
            ("terminal.put", "terminal-attachments-v1"),
            ("machine.exec", "terminal-images-v1"),
        ] {
            if has(method) {
                caps.push(cap)
            }
        }
    } else if s.cfg.socket.is_some() {
        offline.push("Herdr")
    }
    if let Ok(Ok(list)) = rx {
        agents.extend(list);
        caps.push("rex-v1")
    } else if s.cfg.rex_bin.is_some() {
        offline.push("Rex")
    }
    if !caps.contains(&"touch-dialog-v1") && !caps.contains(&"rex-v1") {
        return Err(DOWN);
    }
    Ok(Json(
        json!({"gateway_id":s.id,"protocol":"t3-herdr-v1","capabilities":caps,"agents":agents,"machines":machines,"offline_backends":offline}),
    ))
}
#[derive(Deserialize)]
struct View {
    pane_id: String,
    terminal_id: String,
    history_lines: Option<u32>,
    gateway_id: Option<String>,
}
impl View {
    fn target(&self) -> Target {
        Target {
            pane_id: self.pane_id.clone(),
            terminal_id: self.terminal_id.clone(),
        }
    }
}
async fn output(State(s): State<App>, Query(v): Query<View>) -> R<Json<V>> {
    Ok(Json(
        s.screen(&v.target(), v.history_lines.unwrap_or(0)).await?,
    ))
}
async fn previews(State(s): State<App>, Json(v): Json<V>) -> R<Json<V>> {
    s.verify_hub(&v)?;
    let targets: Vec<Target> = serde_json::from_value(v["targets"].clone()).map_err(|_| BAD)?;
    if targets.len() > 4 {
        return Err(BAD);
    }
    let mut tasks = tokio::task::JoinSet::new();
    for t in targets {
        let app = s.clone();
        tasks.spawn(async move {
            let o = app.screen(&t, 0).await.ok()?;
            let text = o["text"].as_str()?;
            let start = text.char_indices().rev().nth(11999).map_or(0, |x| x.0);
            Some(json!({"pane_id":t.pane_id,"terminal_id":t.terminal_id,"text":&text[start..]}))
        });
    }
    let mut frames = vec![];
    while let Some(out) = tasks.join_next().await {
        if let Ok(Some(f)) = out {
            frames.push(f)
        }
    }
    Ok(Json(json!({"gateway_id":s.id,"frames":frames})))
}
fn valid_id(id: &str) -> bool {
    (1..=100).contains(&id.len())
        && id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"_-:".contains(&c))
}
async fn write(State(s): State<App>, Path(op): Path<String>, Json(v): Json<V>) -> R<Json<V>> {
    if !matches!(op.as_str(), "answer" | "prompt" | "input" | "keys" | "menu") {
        return Err(BAD);
    }
    submit(s, op, v).await
}

// Phone and desktop writes share the same lock and receipt history. Only
// the local workspace can construct a "reply" to an identified Agent.
async fn submit(s: App, op: String, v: V) -> R<Json<V>> {
    s.verify_hub(&v)?;
    let id = v["request_id"]
        .as_str()
        .filter(|s| valid_id(s))
        .ok_or(BAD)?
        .to_owned();
    let digest = hash(&json!([op, v]));
    // Wait before detaching. A disconnected waiter must not start another action.
    // Concurrent retries see the receipt once the original request finishes.
    let mut w = timeout(Duration::from_secs(5), s.writes.clone().lock_owned())
        .await
        .map_err(|_| UNCERTAIN)?;
    // A dropped HTTP connection cannot cancel a write after the terminal received it.
    let result = tokio::spawn(async move {
        if let Some((key, res)) = w.history.get(&id) {
            return if key == &digest { *res } else { Err(STALE) };
        }
        if w.history.len() >= 65536 {
            return Err(Fail(503, "请重启 Hub 后再操作", true));
        }
        let result = s.apply(&op, v, &mut w).await;
        w.history.insert(id, (digest, result));
        result
    })
    .await
    .map_err(|_| UNCERTAIN)?;
    result?;
    Ok(Json(json!({"submitted":true})))
}
impl Service {
    async fn apply(&self, op: &str, v: V, w: &mut Writes) -> R<()> {
        let reply = op == "reply";
        let op = if reply { "prompt" } else { op };
        let t: Target = serde_json::from_value(v.clone()).map_err(|_| BAD)?;
        if op == "menu" {
            return self.apply_menu(&t, &v, w).await;
        }
        let mut text = v["text"].as_str().unwrap_or("").to_string();
        let ids: Vec<String> = v
            .get("attachments")
            .map(|a| serde_json::from_value(a.clone()))
            .transpose()
            .map_err(|_| BAD)?
            .unwrap_or_default();
        let mut keys = vec![];
        if op == "keys" {
            keys = serde_json::from_value::<Vec<String>>(v["keys"].clone()).map_err(|_| BAD)?;
            if !(1..=32).contains(&keys.len())
                || keys.iter().any(|k| {
                    !matches!(
                        k.as_str(),
                        "up" | "down"
                            | "left"
                            | "right"
                            | "enter"
                            | "esc"
                            | "tab"
                            | "space"
                            | "backspace"
                            | "ctrl+c"
                            | "1"
                            | "2"
                            | "3"
                            | "4"
                            | "5"
                            | "6"
                            | "7"
                            | "8"
                            | "9"
                            | "y"
                            | "n"
                            | "s"
                    )
                })
            {
                return Err(BAD);
            }
        } else if op != "answer"
            && (text.encode_utf16().count() > 8000 || (text.trim().is_empty() && ids.is_empty()))
        {
            return Err(BAD);
        }
        if rex::block(&t.pane_id) {
            if op == "answer" || !ids.is_empty() {
                return Err(BAD);
            }
            return self.rex_write(&t, op, &text, keys).await;
        }
        let mut raw = self.current(&t).await?;
        if reply
            && !raw["status"]["app"]
                .as_str()
                .is_some_and(|s| !s.trim().is_empty())
        {
            return Err(STALE);
        }
        if op == "answer" {
            let screen = self.live_screen(&t, &raw).await?;
            let latest = self.current(&t).await?;
            if latest["turn"] != raw["turn"] || latest["status_ms"] != raw["status_ms"] {
                return Err(STALE);
            }
            let d = dialogs::parse(&t, &latest, &screen).ok_or(STALE)?;
            if d.wire["id"] != v["dialog_id"] {
                return Err(STALE);
            }
            keys = d.choose(&v)?;
            if !w
                .answered
                .insert(d.wire["id"].as_str().ok_or(STALE)?.into())
            {
                return Err(STALE);
            }
        }
        let res = if !keys.is_empty() {
            self.rpc("terminal.keys", json!({"terminal":t.pane_id,"keys":keys}))
                .await?
        } else {
            if !ids.is_empty() {
                if op != "prompt"
                    || text.trim_start().starts_with('/')
                    || !raw["status"]["app"].is_string()
                {
                    return Err(BAD);
                }
                text = self.uploads.lock().await.attach(&t, &ids, text)?;
                raw = self.current(&t).await?;
            }
            let state = status(&raw["status"]["state"]);
            if op == "prompt" && !matches!(state, "idle" | "done") {
                return Err(STALE);
            }
            let mut params = json!({"terminal":t.pane_id,"text":text});
            if state == "idle" {
                params["if"] = json!("idle")
            }
            if state == "blocked" && op == "input" {
                params["force"] = json!(true)
            }
            self.rpc("terminal.send", params).await?
        };
        if !res["turn"].is_number() {
            return Err(UNCERTAIN);
        }
        Ok(())
    }
}
