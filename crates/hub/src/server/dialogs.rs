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
const INPUT_WARNING: &str = "Reason: Send input to an existing terminal. This terminal was launched outside the sandbox, bypassing any managed network proxy. The cwd is its launch directory; the terminal's current directory and state may have changed.";
const FOOTER: &str = "Press enter to confirm or esc to cancel";

// A tall input can push just the title off screen. The live viewport must
// include the complete warning, input and choices, even before lookback.
pub(super) fn needs_input_title(raw: &V, live: &str) -> bool {
    if raw["status"]["state"] != "blocked" || raw["status"]["app"] != "codex" {
        return false;
    }
    let clean = plain(live);
    let body = clean.trim();
    if !body.ends_with(FOOTER) || body.contains(INPUT) {
        return false;
    }
    let Some((prefix, input)) = body.split_once("Input: \"") else {
        return false;
    };
    let warning = prefix
        .strip_prefix("Environment: local\n")
        .unwrap_or(prefix);
    warning
        .split_whitespace()
        .eq(INPUT_WARNING.split_whitespace())
        && input
            .lines()
            .any(|row| row.trim().trim_start_matches('›').trim() == "1. Yes, proceed (y)")
}

// Only the immediately adjacent title and optional environment can come
// from scrollback. Preserve the live bytes for the dialog ID and raw view.
pub(super) fn with_input_title(live: &str, extended: &str) -> Option<String> {
    let screen = plain(live);
    let full = plain(extended);
    let prefix = full
        .trim_end()
        .strip_suffix(screen.trim_end())?
        .strip_suffix('\n')?;
    let mut extra = prefix.lines().rev().take(5).filter(|row| !row.is_empty());
    let mut first = extra.next()?;
    if first.trim() == "Environment: local" && screen.trim_start().starts_with("Reason: ") {
        first = extra.next()?;
    }
    if first.trim() != INPUT {
        return None;
    }
    // Retain the original ANSI and spacing so the phone can join the
    // surrounding conversation at the same exact row boundary.
    let start = prefix[..prefix.rfind(first)?]
        .bytes()
        .filter(|&b| b == b'\n')
        .count();
    let count = prefix.split('\n').count() - start;
    let mut joined: String = extended
        .split_inclusive('\n')
        .skip(start)
        .take(count)
        .collect();
    joined.push_str(live);
    Some(joined)
}

// A line wrapped by the terminal starts directly under the option's label.
// Require one cursor and contiguous digits. Never interpret indented extra
// choices, a new paragraph or a second cursor as part of an existing label.
fn option_rows(lines: &[&str], cursor: char) -> Option<Vec<String>> {
    let mut labels = Vec::<String>::new();
    let mut selected = false;
    let mut column = None;
    for &line in lines {
        if line.is_empty() {
            column = None;
            continue;
        }
        let text = line.trim_start();
        let marked = text.starts_with(cursor);
        let row = text.strip_prefix(cursor).unwrap_or(text).trim_start();
        if row.starts_with(|c: char| c.is_ascii_digit()) {
            let label = row.strip_prefix(&format!("{}. ", labels.len() + 1))?;
            if labels.len() >= 9 || label.is_empty() || (marked && selected) {
                return None;
            }
            selected |= marked;
            column = Some(line.chars().count() - label.chars().count());
            labels.push(label.into());
        } else {
            let indent = &line[..line.len() - text.len()];
            if marked
                || text.starts_with(['❯', '›'])
                || column != Some(indent.len())
                || !indent.bytes().all(|b| b == b' ')
            {
                return None;
            }
            let label = labels.last_mut()?;
            label.push(' ');
            label.push_str(text);
        }
    }
    (selected && labels.len() >= 2).then_some(labels)
}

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
        "codex" if footer == FOOTER => {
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
            if subject.is_empty() {
                return None;
            }
            let rows = option_rows(&body[start..], '›')?;
            let n = rows.len();
            if n > 3 || rows[0] != format!("{YES} (y)") || rows[n - 1] != format!("{NO} (esc)") {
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
                let row = rows[1].as_str();
                if q == PATCH && row == "Yes, and don't ask again for these files (a)" {
                    rule = Some((row.strip_suffix(" (a)")?.to_owned(), "a".into()));
                } else if q == EXEC
                    && row.starts_with("Yes, and don't ask again for commands that start with `")
                    && row.ends_with("` (p)")
                    && row.matches('`').count() == 2
                {
                    // Joining a wrap inside a prefix could invent a space in
                    // the scope. Keep the original visible for manual review.
                    let scope = row.split('`').nth(1)?;
                    let exact = format!("`{scope}`");
                    if !scope.trim().is_empty() && body[start..].iter().any(|l| l.contains(&exact))
                    {
                        rule = Some((row.strip_suffix(" (p)")?.to_owned(), "2".into()));
                    }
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
            let labels = option_rows(&lines[first + 1..], '❯')?;
            if labels[0] != "Yes" || labels.last()?.as_str() != "No" {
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

#[cfg(test)]
mod tests {
    use super::*;

    const TERMINAL_INPUT: &str =
        include_str!("../../../../protocol/fixtures/codex--terminal-input.txt");

    #[test]
    fn recover_only_an_adjacent_title_for_the_complete_live_input() {
        let state = json!({"status":{"state":"blocked","app":"codex"}});
        let history = format!("previous output\n{TERMINAL_INPUT}");
        assert!(!needs_input_title(&state, TERMINAL_INPUT));
        for top in ["  Environment:", "  Reason:"] {
            let live = &TERMINAL_INPUT[TERMINAL_INPUT.find(top).unwrap()..];
            assert!(needs_input_title(&state, live));
            assert!(permission("codex", live).is_none());
            let full = with_input_title(live, &history).unwrap();
            assert_eq!(full, TERMINAL_INPUT);
            let styled = TERMINAL_INPUT.replace(INPUT, &format!("\x1b[1m{INPUT}\x1b[0m "));
            let extended = format!("previous output\n\n{styled}");
            assert_eq!(with_input_title(live, &extended).unwrap(), styled);
            let dialog = permission("codex", &full).unwrap();
            assert_eq!(dialog.choose(&json!({"option_id":"0"})).unwrap(), ["y"]);
            assert_eq!(dialog.choose(&json!({"option_id":"1"})).unwrap(), ["esc"]);
            assert!(dialog.wire.get("rules").is_none());
            for changed in [
                history.replace("git status", "git diff"),
                history.replace(INPUT, EXEC),
                history.replace(INPUT, &format!("{INPUT}\nextra text")),
                history.replace(INPUT, &format!("{INPUT}\n\n\n\n\n\n")),
                history.replace(INPUT, &format!("{INPUT}\nEnvironment: other")),
                format!("{history}\nfinished"),
                live.to_owned(),
            ] {
                assert!(with_input_title(live, &changed).is_none());
            }
        }
        let live = &TERMINAL_INPUT[TERMINAL_INPUT.find("  Reason:").unwrap()..];
        for bad in [
            live.replace("sandbox", "unknown"),
            live.replace("Input:", "Value:"),
            live.replace("Reason:", ""),
            live.replace("(y)", "(p)"),
            format!("stray output\n{live}"),
            format!("{live}\nfinished"),
        ] {
            assert!(!needs_input_title(&state, &bad));
        }
        for raw in [
            json!({"status":{"state":"working","app":"codex"}}),
            json!({"status":{"state":"blocked","app":"claude"}}),
        ] {
            assert!(!needs_input_title(&raw, live));
        }
    }

    const CLAUDE: &str =
        include_str!("../../../../protocol/fixtures/claude--v21314-core-permission--w60.txt");
    const CODEX: &str = "Would you like to run the following command?\n\n  Reason: Inspect changes\n  $ git status\n\n› 1. Yes, proceed (y)\n  2. Yes, and don't ask again for commands\n     that start with `git status` (p)\n  3. No, and tell Codex what to do\n     differently (esc)\n\n  Press enter to confirm or esc to cancel";
    fn permission(app: &str, text: &str) -> Option<Dialog> {
        let target = Target {
            pane_id: "lab/t1".into(),
            terminal_id: "fixture".into(),
        };
        parse(
            &target,
            &json!({"status":{"state":"blocked","app":app},"turn":4,"status_ms":7}),
            text,
        )
    }

    #[test]
    fn narrow_claude_prompts_keep_only_explicit_once_and_cancel_actions() {
        let dialog = permission("claude-code", CLAUDE).unwrap();
        assert_eq!(dialog.wire["options"].as_array().unwrap().len(), 2);
        assert!(dialog.wire["subject"]
            .as_str()
            .unwrap()
            .contains("touch probe.txt"));
        assert!(dialog.wire.get("rules").is_none());
        assert_eq!(dialog.choose(&json!({"option_id":"0"})).unwrap(), ["1"]);
        assert_eq!(dialog.choose(&json!({"option_id":"1"})).unwrap(), ["esc"]);
        for id in ["2", "3", "4"] {
            assert!(dialog.choose(&json!({"option_id":id})).is_err());
            assert!(dialog
                .choose(&json!({"option_id":id,"confirmed_rule":"always"}))
                .is_err());
        }
        for bad in [
            CLAUDE.replace("   4. No", "   5. No"),
            CLAUDE.replace("   3. Yes", " ❯ 3. Yes"),
            CLAUDE.replace("      prompts", "   prompts"),
            CLAUDE.replace("      prompts", "      4. extra"),
            CLAUDE.replace("1. Yes", "1. Yes\n      always"),
            CLAUDE.replace("   4. No", "   4. No\n      more"),
        ] {
            assert!(permission("claude", &bad).is_none());
        }
    }

    #[test]
    fn wrapped_codex_choices_preserve_the_last_digit_and_never_infer_a_split_scope() {
        let dialog = permission("codex", CODEX).unwrap();
        assert_eq!(dialog.choose(&json!({"option_id":"1"})).unwrap(), ["3"]);
        assert!(dialog.choose(&json!({"option_id":"2"})).is_err());
        let label = &dialog.wire["rules"][0]["label"];
        assert_eq!(
            label,
            "Yes, and don't ask again for commands that start with `git status`"
        );
        assert_eq!(
            dialog
                .choose(&json!({"option_id":"2","confirmed_rule":label}))
                .unwrap(),
            ["2"]
        );
        let split = CODEX.replace("`git status`", "`git\n     status`");
        let split = permission("codex", &split).unwrap();
        assert!(split.wire.get("rules").is_none());
        assert!(split
            .choose(&json!({"option_id":"2","confirmed_rule":label}))
            .is_err());
        for bad in [
            CODEX.replace("     differently", "   differently"),
            CODEX.replace("  3. No", "  2. No"),
            CODEX.replace("     that", "\n     that"),
            CODEX.replace("  2. Yes", "› 2. Yes"),
            CODEX.replace("     that", "     3. that"),
        ] {
            assert!(permission("codex", &bad).is_none());
        }
    }
}
