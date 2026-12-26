use super::*;
use std::process::Stdio;
use tokio::process::Command;

fn valid(s: &str, k: &str) -> bool {
    s.strip_prefix(k)
        .is_some_and(|s| s.len() == 36 && Uuid::parse_str(s).is_ok())
}
pub(super) fn block(s: &str) -> bool {
    valid(s, "block:")
}
fn arr<'a>(v: &'a V, k: &str) -> R<&'a Vec<V>> {
    v[k].as_array().ok_or(DOWN)
}
impl Service {
    async fn rex(&self, args: &[&str], input: Option<&str>) -> R<String> {
        let mut cmd = Command::new(self.cfg.rex_bin.as_ref().ok_or(DOWN)?);
        cmd.env_remove("REX_SERVER")
            .env_remove("REX_SESSION")
            .env_remove("REX_BLOCK")
            .args(["--autostart=false", "--color=never", "-S"])
            .arg(format!(
                "unix://{}",
                self.cfg.rex_socket.as_ref().ok_or(DOWN)?.display()
            ))
            .args(args)
            .kill_on_drop(true)
            .stderr(Stdio::null())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped());
        timeout(Duration::from_millis(3500), async {
            let mut child = cmd.spawn().map_err(|_| DOWN)?;
            if let Some(mut pipe) = child.stdin.take() {
                if let Some(text) = input {
                    pipe.write_all(text.as_bytes()).await.map_err(|_| DOWN)?
                }
            }
            let mut bytes = String::new();
            child
                .stdout
                .take()
                .ok_or(DOWN)?
                .take(2097153)
                .read_to_string(&mut bytes)
                .await
                .map_err(|_| DOWN)?;
            if bytes.len() > 2097152 || !child.wait().await.map_err(|_| DOWN)?.success() {
                return Err(DOWN);
            }
            Ok(bytes)
        })
        .await
        .map_err(|_| DOWN)?
    }
    async fn rex_json(&self, args: &[&str]) -> R<V> {
        serde_json::from_str(&self.rex(args, None).await?).map_err(|_| DOWN)
    }
    async fn inspect(&self, id: &str, name: &str) -> R<Option<V>> {
        let a = ["block", "call", "-b", id, "process"];
        let b = ["block", "call", "-b", id, "program_status"];
        let (p, r) = tokio::try_join!(self.rex_json(&a), self.rex_json(&b))?;
        let child = &p["child"];
        let Some(pid) = child["pid"]
            .as_u64()
            .filter(|pid| *pid > 0 && p["last_exit"].is_null())
        else {
            return Ok(None);
        };
        let front = p["foreground"]["pid"].as_u64().unwrap_or(pid);
        let row = arr(&r, "records")?.iter().find(|s| {
            s["id"].as_str().unwrap_or("").is_empty()
                && s["owner"]["pid"] == front
                && !(front == pid && child["argv0"].as_str().unwrap_or("").starts_with('-'))
        });
        let app = row
            .and_then(|r| {
                r["effective_app"]
                    .as_str()
                    .filter(|a| !a.is_empty())
                    .or(r["app"].as_str())
            })
            .map(str::trim)
            .filter(|a| !a.is_empty());
        let state = if app.is_some() {
            status(&row.unwrap()["state"])
        } else {
            "unknown"
        };
        Ok(Some(
            json!({"backend":"rex","capabilities":["rex-v1","terminal-input-v1","terminal-history-v1"],"pane_id":id,"terminal_id":hash(&json!([id,pid,front,app])),"agent":app,"agent_status":state,"name":name,"title":null}),
        ))
    }
    pub(super) async fn rex_list(&self) -> R<Vec<V>> {
        let sessions = self.rex_json(&["ls", "--json", "--short=false"]).await?;
        let mut names = HashMap::new();
        let mut out = vec![];
        for s in arr(&sessions, "sessions")? {
            let sid = s["session_id"]
                .as_str()
                .filter(|s| valid(s, "session:"))
                .ok_or(DOWN)?;
            let windows = self
                .rex_json(&["window", "ls", "-s", sid, "--json"])
                .await?;
            for w in arr(&windows, "windows")? {
                for l in arr(w, "layers")? {
                    for b in arr(l, "blocks")? {
                        let Some(id) = b["block_id"].as_str().filter(|s| block(s)) else {
                            continue;
                        };
                        if b["creator_name"] != "com.superlogical.terminal" {
                            continue;
                        }
                        let name = [
                            s["label"].as_str(),
                            w["label"].as_str(),
                            Some(
                                b["label"]
                                    .as_str()
                                    .filter(|s| !s.is_empty())
                                    .unwrap_or(&id[id.len() - 8..]),
                            ),
                        ]
                        .into_iter()
                        .flatten()
                        .filter(|s| !s.is_empty())
                        .collect::<Vec<_>>()
                        .join(" · ");
                        if let Some(row) = self.inspect(id, &name).await? {
                            out.push(row);
                            names.insert(id.to_owned(), name);
                        }
                    }
                }
            }
        }
        *self.rex_names.lock().await = names;
        Ok(out)
    }
    async fn rex_check(&self, t: &Target, prompt: bool) -> R<()> {
        let name = self
            .rex_names
            .lock()
            .await
            .get(&t.pane_id)
            .cloned()
            .ok_or(STALE)?;
        let row = self.inspect(&t.pane_id, &name).await?.ok_or(STALE)?;
        if row["terminal_id"] != t.terminal_id
            || (prompt && !matches!(row["agent_status"].as_str(), Some("idle" | "done")))
        {
            return Err(STALE);
        }
        Ok(())
    }
    pub(super) async fn rex_read(&self, t: &Target, lines: u32) -> R<String> {
        self.rex_check(t, false).await?;
        let id = &t.pane_id;
        let size = self.rex_json(&["block", "call", "-b", id, "size"]).await?;
        let count = size["rows"]
            .as_u64()
            .filter(|r| (1..=65536).contains(r))
            .ok_or(DOWN)?
            + u64::from(lines);
        let budget = (count * 256).clamp(32768, 262144);
        let head = self
            .rex_json(&[
                "block",
                "call",
                "-b",
                id,
                "format",
                &json!({"format":"text","unwrap":false,"max_bytes":budget}).to_string(),
            ])
            .await?;
        let text = if head["eof"] == true {
            head["content"].as_str().ok_or(DOWN)?.to_owned()
        } else {
            let offset = head["total"].as_u64().ok_or(DOWN)?.saturating_sub(budget);
            let tail=self.rex_json(&["block","call","-b",id,"blob_read",&json!({"id":head["id"].as_str().ok_or(DOWN)?,"offset":offset,"max_bytes":983040}).to_string()]).await?;
            if tail["eof"] != true {
                return Err(DOWN);
            }
            let b = tail["data"].as_str().ok_or(DOWN)?;
            if offset > 0 {
                b.split_once('\n').ok_or(DOWN)?.1.to_owned()
            } else {
                b.to_owned()
            }
        };
        let mut rows = text.lines().rev().take(count as usize).collect::<Vec<_>>();
        rows.reverse();
        Ok(rows.join("\n"))
    }
    pub(super) async fn rex_write(
        &self,
        t: &Target,
        op: &str,
        text: &str,
        mut keys: Vec<String>,
    ) -> R<()> {
        self.rex_check(t, op == "prompt").await?;
        if op != "keys" {
            if text.chars().any(char::is_control) {
                return Err(BAD);
            }
            self.rex(&["send", "-b", &t.pane_id], Some(text))
                .await
                .map_err(|_| UNCERTAIN)?;
            self.rex_check(t, op == "prompt")
                .await
                .map_err(|_| UNCERTAIN)?;
            keys.push("enter".into());
        }
        let mut args = vec!["send-key", "-b", t.pane_id.as_str(), "--"];
        args.extend(
            keys.iter()
                .map(|k| if k == "esc" { "escape" } else { k.as_str() }),
        );
        self.rex(&args, None).await.map_err(|_| UNCERTAIN)?;
        Ok(())
    }
}
