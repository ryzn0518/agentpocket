use super::*;
use regex::Regex;
use std::sync::LazyLock;
pub(super) struct Menu {
    pub wire: V,
    buttons: Vec<(&'static str, &'static str)>,
    selected: usize,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Selection {
    action_id: String,
    option_id: Option<String>,
    checked_ids: Option<Vec<String>>,
}
struct Step {
    keys: Vec<String>,
    // Expected screen after moving or toggling. Only the last key commits.
    expected: Option<V>,
}
impl Menu {
    fn selection(&self, data: &V) -> R<Vec<Step>> {
        let selection: Selection = serde_json::from_value(data.clone()).map_err(|_| BAD)?;
        let confirm = self
            .buttons
            .iter()
            .find(|(id, key)| *id == selection.action_id && matches!(*key, "enter" | "s"))
            .ok_or(BAD)?
            .1;
        let multi = self.wire["kind"] == "multi-select";
        let options = self.wire["options"].as_array().ok_or(BAD)?;
        let mut changes = Vec::new();
        match (multi, selection.option_id, selection.checked_ids) {
            (false, Some(id), None) => {
                changes.push(options.iter().position(|o| o["id"] == id).ok_or(BAD)?);
            }
            (true, None, Some(ids)) => {
                let checked: HashSet<_> = ids.iter().map(String::as_str).collect();
                if checked.len() != ids.len()
                    || ids.iter().any(|id| !options.iter().any(|o| o["id"] == *id))
                    || !self.buttons.iter().any(|(_, key)| *key == "space")
                {
                    return Err(BAD);
                }
                for (i, option) in options.iter().enumerate() {
                    if option["checked"] != checked.contains(option["id"].as_str().ok_or(BAD)?) {
                        changes.push(i);
                    }
                }
            }
            _ => return Err(BAD),
        }
        let mut plan = Vec::new();
        let mut expected = self.wire.clone();
        let mut at = self.selected;
        for i in changes {
            if i != at {
                expected["options"][at]["selected"] = json!(false);
                expected["options"][i]["selected"] = json!(true);
                plan.push(Step {
                    keys: vec![if i > at { "down".into() } else { "up".into() }; i.abs_diff(at)],
                    expected: Some(expected.clone()),
                });
                at = i;
            }
            if multi {
                let was = expected["options"][i]["checked"].as_bool().ok_or(BAD)?;
                expected["options"][i]["checked"] = json!(!was);
                plan.push(Step {
                    keys: vec!["space".into()],
                    expected: Some(expected.clone()),
                });
            }
        }
        plan.push(Step {
            keys: vec![confirm.into()],
            expected: None,
        });
        Ok(plan)
    }
    fn keys(&self, choice: &V) -> R<Vec<String>> {
        if choice.as_object().is_none_or(|c| c.len() != 1) {
            return Err(BAD);
        }
        if let Some(option) = choice["option_id"].as_str() {
            let i = self.wire["options"]
                .as_array()
                .ok_or(BAD)?
                .iter()
                .position(|r| r["id"] == option)
                .ok_or(STALE)?;
            if i == self.selected {
                return Err(BAD);
            }
            return Ok(vec![
                if i > self.selected {
                    "down".into()
                } else {
                    "up".into()
                };
                i.abs_diff(self.selected)
            ]);
        }
        let key = self
            .buttons
            .iter()
            .find(|(id, _)| choice["action_id"] == *id)
            .ok_or(STALE)?
            .1;
        Ok(vec![key.into()])
    }
}
impl Service {
    pub(super) async fn menu(&self, t: &Target, raw: &V, text: &str) -> Option<Menu> {
        let data = parse(raw, text);
        let mut seen = self.menus.lock().await;
        let Some((mut wire, buttons, selected)) = data else {
            seen.remove(&t.terminal_id);
            return None;
        };
        let signature = hash(&json!([t.terminal_id, raw["turn"], raw["status_ms"], text]));
        if seen.len() > 1024 {
            seen.clear()
        }
        let record = seen.entry(t.terminal_id.clone()).or_default();
        if record.0 != signature {
            *record = (signature, hash(&json!(Uuid::new_v4().to_string())))
        }
        wire["id"] = json!(record.1);
        Some(Menu {
            wire,
            buttons,
            selected,
        })
    }
    async fn read_menu(&self, t: &Target) -> R<Menu> {
        let raw = self.current(t).await?;
        let text = self.capture(t, 0).await?;
        let latest = self.current(t).await?;
        if raw["turn"] != latest["turn"] || raw["status_ms"] != latest["status_ms"] {
            return Err(STALE);
        }
        self.menu(t, &latest, &text).await.ok_or(STALE)
    }
    // Retry reads only. A changed prompt, a missing receipt or a partial
    // redraw must never cause another key or a blind confirmation.
    async fn read_back(&self, t: &Target, previous: &V, expected: &V) -> R<Menu> {
        for attempt in 0..12 {
            if attempt > 0 {
                tokio::time::sleep(Duration::from_millis(80)).await;
            }
            let observed = self.read_menu(t).await.map_err(|_| UNCERTAIN)?;
            let mut normalized = observed.wire.clone();
            normalized["id"] = expected["id"].clone();
            if normalized == *expected {
                return Ok(observed);
            }
            normalized["id"] = previous["id"].clone();
            if normalized != *previous {
                return Err(UNCERTAIN);
            }
        }
        Err(UNCERTAIN)
    }
    pub(super) async fn apply_menu(&self, t: &Target, v: &V, w: &mut Writes) -> R<()> {
        let mut menu = self.read_menu(t).await?;
        if v["menu_id"] != menu.wire["id"] {
            return Err(STALE);
        }
        let choice = &v["choice"];
        let plans = if let Some(data) = choice.get("apply") {
            if choice.as_object().is_none_or(|o| o.len() != 1) {
                return Err(BAD);
            }
            menu.selection(data)?
        } else {
            vec![Step {
                keys: menu.keys(choice)?,
                expected: None,
            }]
        };
        for (index, step) in plans.into_iter().enumerate() {
            let changed = if index == 0 { STALE } else { UNCERTAIN };
            if index != 0 && self.read_menu(t).await.map_err(|_| UNCERTAIN)?.wire != menu.wire {
                return Err(UNCERTAIN);
            }
            if !w
                .answered
                .insert(menu.wire["id"].as_str().ok_or(BAD)?.to_owned())
            {
                return Err(changed);
            }
            let r = self
                .rpc(
                    "terminal.keys",
                    json!({"terminal":t.pane_id,"keys":step.keys}),
                )
                .await
                .map_err(|_| UNCERTAIN)?;
            if !r["turn"].is_number() {
                return Err(UNCERTAIN);
            }
            if let Some(expected) = step.expected {
                menu = self.read_back(t, &menu.wire, &expected).await?;
            }
        }
        Ok(())
    }
}
type Parsed = (V, Vec<(&'static str, &'static str)>, usize);
fn parse(raw: &V, text: &str) -> Option<Parsed> {
    if !matches!(
        raw["status"]["app"].as_str(),
        Some("claude" | "claude-code" | "codex")
    ) || raw["status"]["state"] == "working"
    {
        return None;
    }
    static ROW: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"^\s*([›❯>]?)\s*(?:([0-9]{1,2})\.\s+)?(?:\[([xX ])\]\s+)?(.+)$").unwrap()
    });
    let plain = dialogs::plain(text);
    let mut lines = plain.trim_end().lines().rev().take(65);
    let footer = lines.next()?.trim();
    let mut actions = vec![];
    let mut buttons = vec![];
    let mut add = |id: &'static str, key: &'static str, label: &str| {
        actions.push(json!({"id":id,"label":label,"cancel":key=="esc","adjustment":matches!(key,"space"|"left"|"right")}));
        buttons.push((id, key));
    };
    let mut multi = false;
    match footer {
        "Press enter to confirm, or esc to exit."
        | "Enter to confirm · Esc to cancel"
        | "↑/↓ to navigate · Enter to confirm · Esc to cancel" => {
            add("0", "enter", "确认选择")
        }
        "Press enter to select reasoning effort, or esc to exit." => {
            add("0", "enter", "选择推理强度")
        }
        "↑/↓ to navigate · Space to toggle · Enter to apply · Esc to cancel" => {
            multi = true;
            add("92", "space", "切换勾选");
            add("0", "enter", "应用选择")
        }
        "Enter to set as default · s to use this session only · Esc to cancel" => {
            add("0", "enter", "设为默认（影响新会话）");
            add("1", "s", "仅用于当前会话")
        }
        _ => return None,
    }
    add("8", "esc", "取消");
    let mut options = vec![];
    let mut effort = None;
    let title = loop {
        let line = lines.next()?.trim_end();
        let l = line.trim();
        if l.is_empty() {
            continue;
        }
        match l.to_lowercase().as_str() {
            "select model"
            | "select a model"
            | "select model and reasoning effort"
            | "choose model" => break "选择模型",
            "select reasoning effort" | "select effort" => break "推理强度",
            "select tools" | "choose tools" => break "选择工具",
            "select features" | "select options" | "select mode" => break "选择选项",
            _ => {}
        }
        if let Some(e) = l.strip_suffix(" effort ← → to adjust") {
            if effort.is_some() {
                return None;
            }
            effort = Some(e.trim_start_matches('●').trim());
            add("90", "left", "降低强度");
            add("91", "right", "提高强度");
            continue;
        }
        let m = ROW.captures(line)?;
        if m.get(3).is_some() != multi || (!multi && m.get(2).is_none()) {
            return None;
        }
        let label = m.get(4)?.as_str();
        if label.len() > 2048 || options.len() >= 32 {
            return None;
        }
        let (label, desc) = label.split_once("  ").unwrap_or((label, ""));
        options.push(json!({"label":label,"description":desc.trim(),"selected":!m[1].is_empty()}));
        if let Some(flag) = m.get(3) {
            options.last_mut()?["checked"] = json!(flag.as_str() != " ")
        }
    };
    if !(2..=32).contains(&options.len())
        || options.iter().filter(|r| r["selected"] == true).count() != 1
    {
        return None;
    }
    options.reverse();
    for (i, o) in options.iter_mut().enumerate() {
        o["id"] = json!(i.to_string())
    }
    let selected = options.iter().position(|r| r["selected"] == true)?;
    let mut wire = json!({"title":title,"kind":if multi{"multi-select"}else if title.contains("工具")||title.contains("选项"){"select"}else{"model"},"options":options,"actions":actions,"canNavigate":true});
    if let Some(e) = effort {
        wire["effort"] = e.into()
    }
    Some((wire, buttons, selected))
}
