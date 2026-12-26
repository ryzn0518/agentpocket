use super::*;
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use std::{path::PathBuf, time::Instant};
const LIMIT: usize = 8 * 1024 * 1024;
struct Upload {
    target: Target,
    name: String,
    size: usize,
    data: Vec<u8>,
    touched: Instant,
    receipt: Option<R<V>>,
}
#[derive(Default)]
pub(super) struct Uploads(HashMap<String, Upload>);
impl Uploads {
    fn prune(&mut self) {
        self.0.retain(|_, u| u.touched.elapsed().as_secs() < 1800)
    }
    pub fn attach(&mut self, t: &Target, ids: &[String], mut text: String) -> R<String> {
        self.prune();
        if ids.len() > 4 || ids.iter().collect::<HashSet<_>>().len() != ids.len() {
            return Err(BAD);
        }
        if !text.is_empty() {
            text.push('\n')
        }
        text.push_str("附件已上传到本会话所在机器，请按需读取以下文件：");
        for id in ids {
            let u = self.0.get(id).filter(|u| u.target == *t).ok_or(STALE)?;
            let r = u
                .receipt
                .as_ref()
                .and_then(|v| v.as_ref().ok())
                .ok_or(STALE)?;
            text.push_str(&format!("\n- {}: {}", r["name"], r["path"]));
        }
        Ok(text)
    }
}
pub(super) async fn upload(
    State(s): State<App>,
    Path(op): Path<String>,
    Json(v): Json<V>,
) -> R<Json<V>> {
    s.verify_hub(&v)?;
    let t: Target = serde_json::from_value(v.clone()).map_err(|_| BAD)?;
    let id = v["upload_id"].as_str().filter(|a| valid_id(a)).ok_or(BAD)?;
    let mut entries = s.uploads.try_lock().map_err(|_| BUSY)?;
    entries.prune();
    if op == "begin" {
        let name = v["name"].as_str().ok_or(BAD)?;
        let size = v["size"]
            .as_u64()
            .filter(|n| *n <= LIMIT as u64)
            .ok_or(BAD)? as usize;
        if name.is_empty()
            || name.encode_utf16().count() > 180
            || matches!(name, "." | "..")
            || name.contains(['/', '\\'])
            || name.chars().any(char::is_control)
        {
            return Err(BAD);
        }
        if let Some(old) = entries.0.get(id) {
            if old.name != name || old.size != size || old.target != t {
                return Err(STALE);
            }
            return Ok(Json(
                json!({"received":if old.receipt.is_some(){size}else{old.data.len()}}),
            ));
        }
        if entries.0.len() >= 128
            || entries
                .0
                .values()
                .filter(|e| e.receipt.is_none())
                .map(|e| e.size)
                .sum::<usize>()
                + size
                > 4 * LIMIT
        {
            return Err(BUSY);
        }
        s.current(&t).await?;
        entries.0.insert(
            id.to_string(),
            Upload {
                target: t,
                name: name.to_owned(),
                size,
                data: vec![],
                touched: Instant::now(),
                receipt: None,
            },
        );
        return Ok(Json(json!({"received":0})));
    }
    let u = entries
        .0
        .get_mut(id)
        .filter(|u| u.target == t)
        .ok_or(STALE)?;
    u.touched = Instant::now();
    match op.as_str() {
        "chunk" if u.receipt.is_none() => {
            let offset = v["offset"]
                .as_u64()
                .filter(|n| *n <= u.data.len() as u64)
                .ok_or(BAD)? as usize;
            let bytes = B64
                .decode(v["data"].as_str().ok_or(BAD)?)
                .map_err(|_| BAD)?;
            if bytes.is_empty() || bytes.len() > 192 * 1024 || offset + bytes.len() > u.size {
                return Err(BAD);
            }
            if offset == u.data.len() {
                u.data.extend(bytes)
            } else if u.data.get(offset..offset + bytes.len()) != Some(bytes.as_slice()) {
                return Err(STALE);
            }
            Ok(Json(json!({"received":u.data.len()})))
        }
        "abort" => {
            entries.0.remove(id);
            Ok(Json(json!({"received":0})))
        }
        "finish" => {
            if let Some(done) = &u.receipt {
                return done.clone().map(Json);
            }
            if u.size != u.data.len() {
                return Err(BAD);
            }
            s.current(&t).await?;
            // Keep a tombstone if cancellation interrupts the write.
            u.receipt = Some(Err(UNCERTAIN));
            let bytes = std::mem::take(&mut u.data);
            let output = s
                .rpc(
                    "terminal.put",
                    json!({"terminal":t.pane_id,"name":u.name,"data":B64.encode(bytes)}),
                )
                .await?;
            let path = output["path"]
                .as_str()
                .filter(|p| !p.is_empty() && p.len() <= 4096 && output["bytes"] == u.size)
                .ok_or(UNCERTAIN)?;
            let receipt = json!({"gateway_id":s.id,"pane_id":t.pane_id,"terminal_id":t.terminal_id,"upload_id":id,"name":u.name,"size":u.size,"path":path});
            u.receipt = Some(Ok(receipt.clone()));
            Ok(Json(receipt))
        }
        _ => Err(BAD),
    }
}
fn references(text: &str, cwd: &str) -> Vec<PathBuf> {
    use std::sync::LazyLock;
    static REF: LazyLock<regex::Regex> = LazyLock::new(|| {
        regex::Regex::new(r#"[`"]([^`"\n]+)[`"]|\]\(([^)\n]+)\)|(?:^|[\s('=：])([\pL\pN_@./-]+\.[a-zA-Z0-9_-]{1,12})\b"#).unwrap()
    });
    static EXT: LazyLock<regex::Regex> =
        LazyLock::new(|| regex::Regex::new(r"\.[a-zA-Z0-9_-]{1,12}$").unwrap());
    let mut out = vec![];
    for c in REF.captures_iter(&dialogs::plain(text)) {
        let Some(r) = c.iter().skip(1).flatten().next() else {
            continue;
        };
        let name = r.as_str();
        if name.len() > 4096
            || !EXT.is_match(name)
            || name.contains("://")
            || name.starts_with("~/")
            || name.chars().any(char::is_control)
        {
            continue;
        }
        let mut path = PathBuf::new();
        for part in std::path::Path::new(cwd).join(name).components() {
            match part {
                std::path::Component::ParentDir => {
                    path.pop();
                }
                _ => path.push(part),
            }
        }
        if path.is_absolute() && !out.contains(&path) {
            out.push(path)
        }
        if out.len() >= 64 {
            break;
        }
    }
    out
}
async fn listing(s: &Service, t: &Target) -> R<V> {
    let raw = s.current(t).await?;
    let cwd = raw["foreground"]["cwd"]
        .as_str()
        .or(raw["cwd"].as_str())
        .filter(|v| v.starts_with('/'))
        .ok_or(STALE)?;
    let text = s.capture(t, 1000).await?;
    let latest = s.current(t).await?;
    if latest["foreground"]["cwd"]
        .as_str()
        .or(latest["cwd"].as_str())
        != Some(cwd)
    {
        return Err(STALE);
    }
    let files=references(&text,cwd).iter().map(|p|json!({"id":hash(&json!([s.id,t.terminal_id,cwd,p])),"name":p.file_name().and_then(|n|n.to_str()),"path":p})).collect::<Vec<_>>();
    Ok(
        json!({"gateway_id":s.id,"pane_id":t.pane_id,"terminal_id":t.terminal_id,"cwd":cwd,"files":files}),
    )
}
pub(super) async fn list(State(s): State<App>, Query(t): Query<Target>) -> R<Json<V>> {
    Ok(Json(listing(&s, &t).await?))
}
pub(super) async fn read(State(s): State<App>, Json(v): Json<V>) -> R<Json<V>> {
    download(s, v, false).await
}
pub(super) async fn image(State(s): State<App>, Json(v): Json<V>) -> R<Json<V>> {
    download(s, v, true).await
}
async fn download(s: App, v: V, image: bool) -> R<Json<V>> {
    let _slot = s.downloads.try_acquire().map_err(|_| BUSY)?;
    s.verify_hub(&v)?;
    let t: Target = serde_json::from_value(v.clone()).map_err(|_| BAD)?;
    let l = listing(&s, &t).await?;
    let file = l["files"]
        .as_array()
        .ok_or(DOWN)?
        .iter()
        .find(|f| f["id"] == v["file_id"])
        .ok_or(STALE)?;
    let path = file["path"].as_str().ok_or(BAD)?;
    let machine = t.pane_id.rsplit_once('/').map(|(host, _)| host);
    let mut out =
        json!({"gateway_id":s.id,"pane_id":t.pane_id,"terminal_id":t.terminal_id,"file":file});
    if !image {
        let mut params = json!({"path":path});
        if let Some(m) = machine {
            params["on"] = json!(m)
        }
        let f = s.rpc("file.read", params).await?;
        let text = f["text"].as_str().ok_or(DOWN)?;
        if text.len() > LIMIT || f["first"] != 1 || f["last"] != f["lines"] || !f["lines"].is_u64()
        {
            return Err(Fail(413, "文本超过限制或不完整", true));
        }
        out["text"] = json!(text);
        out["bytes"] = json!(text.len());
        out["lines"] = f["lines"].clone();
    } else {
        if !matches!(
            path.rsplit('.')
                .next()
                .unwrap_or("")
                .to_ascii_lowercase()
                .as_str(),
            "png" | "jpg" | "jpeg" | "gif" | "webp"
        ) {
            return Err(BAD);
        }
        let bytes = if let Some(m) = machine {
            // The same bounded, fixed reader as the original gateway. No shell or client-specified commands.
            const PROGRAM:&str="import os,stat,sys\nfd=os.open(sys.argv[1],os.O_RDONLY|os.O_NONBLOCK)\ns=os.fstat(fd)\nif not stat.S_ISREG(s.st_mode) or s.st_size>8388608: sys.exit(3)\nsys.stdout.buffer.write(os.fdopen(fd,'rb').read(8388609))";
            let f = s
                .rpc(
                    "machine.exec",
                    json!({"on":m,"argv":["python3","-I","-c",PROGRAM,path],"timeout":15}),
                )
                .await?;
            if f["code"] != 0 || f["truncated"] != false || f["timed_out"] != false {
                return Err(DOWN);
            }
            B64.decode(
                f["stdout"]
                    .as_str()
                    .filter(|s| s.len() <= LIMIT.div_ceil(3) * 4)
                    .ok_or(DOWN)?,
            )
            .map_err(|_| DOWN)?
        } else {
            let f = tokio::fs::OpenOptions::new()
                .read(true)
                .custom_flags(libc::O_NONBLOCK)
                .open(path)
                .await
                .map_err(|_| STALE)?;
            if !f.metadata().await.map_err(|_| STALE)?.is_file() {
                return Err(BAD);
            }
            let mut b = vec![];
            f.take((LIMIT + 1) as u64)
                .read_to_end(&mut b)
                .await
                .map_err(|_| DOWN)?;
            b
        };
        if bytes.len() > LIMIT {
            return Err(Fail(413, "图片超过 8 MB", true));
        }
        use imagesize::ImageType;
        let mime = match imagesize::image_type(&bytes).map_err(|_| BAD)? {
            ImageType::Png => "image/png",
            ImageType::Jpeg => "image/jpeg",
            ImageType::Webp => "image/webp",
            ImageType::Gif => "image/gif",
            _ => return Err(BAD),
        };
        let dim = imagesize::blob_size(&bytes).map_err(|_| BAD)?;
        if !(1..=16384).contains(&dim.width)
            || !(1..=16384).contains(&dim.height)
            || dim.width * dim.height > 40000000
        {
            return Err(BAD);
        }
        out["data"] = json!(B64.encode(&bytes));
        out["bytes"] = json!(bytes.len());
        out["mime"] = json!(mime);
        out["width"] = json!(dim.width);
        out["height"] = json!(dim.height);
    }
    s.current(&t).await?;
    Ok(Json(out))
}
