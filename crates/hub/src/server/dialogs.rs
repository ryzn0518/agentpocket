use super::*;
use regex::Regex;
use std::sync::LazyLock;

pub(super) fn plain(text: &str) -> String {
    static ANSI: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\x1b\[[0-9;:]*m").unwrap());
    ANSI.replace_all(text, "")
        .lines()
        .map(str::trim_end)
        .collect::<Vec<_>>()
        .join("\n")
}
pub(super) struct Dialog {
    pub wire: V,
    keys: Vec<Vec<String>>,
    rule: Option<(String, String)>,
}
impl Dialog {
    pub fn choose(&self, v: &V) -> R<Vec<String>> {
        let id = v["option_id"].as_str().ok_or(BAD)?;
        if let Some(label) = v.get("confirmed_rule") {
            let (name, k) = self.rule.as_ref().ok_or(STALE)?;
            if id != "2" || label != name {
                return Err(STALE);
            }
            return Ok(vec![k.clone()]);
        }
        self.keys
            .iter()
            .enumerate()
            .find(|(n, _)| n.to_string() == id)
            .map(|(_, k)| k.clone())
            .ok_or(STALE)
    }
}
const EXEC: &str = "Would you like to run the following command?";
const PATCH: &str = "Would you like to make the following edits?";
const INPUT: &str = "Would you like to send input to the existing terminal?";
const YES: &str = "Yes, proceed";
const NO: &str = "No, and tell Codex what to do differently";
pub(super) fn parse(t: &Target, raw: &V, text: &str) -> Option<Dialog> {
    if raw["status"]["state"] != "blocked" {
        return None;
    }
    let app = raw["status"]["app"].as_str()?;
    let clean = plain(text);
    if clean.chars().any(|c| {
        (c.is_control() && !matches!(c, '\t' | '\n'))
            || matches!(c,'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}')
    }) {
        return None;
    }
    let id = hash(&json!([t.terminal_id, raw["turn"], raw["status_ms"], text]));
    let mut lines = clean.trim_end().lines().collect::<Vec<_>>();
    let footer = lines.pop()?.trim();
    let mut rule = None;
    let (question, subject, labels, keys) = match app {
        "codex" if footer == "Press enter to confirm or esc to cancel" => {
            let first = lines
                .iter()
                .rposition(|s| matches!(s.trim(), EXEC | PATCH | INPUT))?;
            let q = lines[first].trim();
            let body = &lines[first + 1..];
            let strip = |s: &&str| s.trim().trim_start_matches('›').trim().to_owned();
            let start = body
                .iter()
                .position(|s| strip(s) == "1. Yes, proceed (y)")?;
            let subject = body[..start].join("\n").trim().to_owned();
            if subject.is_empty()
                || body[start..]
                    .iter()
                    .filter(|l| l.trim_start().starts_with('›'))
                    .count()
                    != 1
            {
                return None;
            }
            let rows = body[start..]
                .iter()
                .filter(|s| !s.is_empty())
                .map(strip)
                .collect::<Vec<_>>();
            let n = rows.len();
            if !(2..=3).contains(&n) || rows[n - 1] != format!("{n}. {NO} (esc)") {
                return None;
            }
            if q == INPUT {
                if n != 2
                    || !subject
                        .lines()
                        .any(|l| l.trim_start().starts_with("Reason: "))
                {
                    return None;
                }
                let inputs: Vec<_> = subject
                    .lines()
                    .filter_map(|l| l.trim_start().strip_prefix("Input: "))
                    .collect();
                if inputs.len() != 1 || !inputs[0].starts_with('"') || !subject.ends_with('"') {
                    return None;
                }
                let value = subject.split_once("Input: ")?.1.replace('\n', "");
                if serde_json::from_str::<String>(&value)
                    .ok()?
                    .chars()
                    .any(|c| c.is_control() && !matches!(c, '\n' | '\t'))
                {
                    return None;
                }
            }
            if q == EXEC && !subject.lines().any(|l| l.trim_start().starts_with("$ ")) {
                return None;
            }
            if q == PATCH
                && !subject
                    .lines()
                    .any(|l| l.trim_start().starts_with("Destination: "))
            {
                return None;
            }
            if n == 3 {
                let row = rows[1].strip_prefix("2. ")?;
                if q == PATCH && row == "Yes, and don't ask again for these files (a)" {
                    rule = Some((row.strip_suffix(" (a)")?.to_owned(), "a".into()));
                } else if q == EXEC
                    && row.starts_with("Yes, and don't ask again for commands that start with `")
                    && row.ends_with("` (p)")
                    && row.matches('`').count() == 2
                {
                    rule = Some((row.strip_suffix(" (p)")?.to_owned(), "2".into()));
                } else {
                    return None;
                }
            }
            let shortcuts = if q == EXEC {
                vec![vec!["1".into()], vec![n.to_string()]]
            } else {
                vec![vec!["y".into()], vec!["esc".into()]]
            };
            (q, subject, vec![YES, NO], shortcuts)
        }
        "claude" | "claude-code" if footer.starts_with("Esc to cancel") => {
            let first = lines
                .iter()
                .rposition(|s| s.trim() == "Do you want to proceed?")?;
            let opts = lines[first + 1..]
                .iter()
                .filter(|l| !l.is_empty())
                .collect::<Vec<_>>();
            if !(2..=9).contains(&opts.len())
                || opts
                    .iter()
                    .filter(|l| l.trim_start().starts_with('❯'))
                    .count()
                    != 1
            {
                return None;
            }
            let mut labels = vec![];
            for (i, l) in opts.iter().enumerate() {
                let item = l
                    .trim()
                    .trim_start_matches('❯')
                    .trim()
                    .strip_prefix(&format!("{}. ", i + 1))?;
                if item.is_empty() {
                    return None;
                }
                labels.push(item);
            }
            if labels[0] != "Yes" || labels.last() != Some(&"No") {
                return None;
            }
            (
                "Do you want to proceed?",
                lines[..first].join("\n"),
                vec!["Yes", "No"],
                vec![vec!["1".into()], vec!["esc".into()]],
            )
        }
        _ => return None,
    };
    let options = labels
        .iter()
        .enumerate()
        .map(|(i, label)| json!({"id":i.to_string(),"label":label}))
        .collect::<Vec<_>>();
    let mut wire = json!({"family":"permission","id":id,"question":question,"subject":subject,"options":options});
    if let Some((label, _)) = &rule {
        wire["rules"] = json!([{"id":"2","label":label}]);
    }
    Some(Dialog { wire, keys, rule })
}
