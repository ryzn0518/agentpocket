import type { Screen } from "./screen.ts";
import { readKeyHintFooter } from "../vendor/collie/harness/menu-hints.ts";
import type { HerdrKey } from "./contracts.ts";
import { menuLines, modelMenuFromLines } from "./modelMenu.ts";

export interface InteractionMenu {
  title: string;
  kind: "model" | "select" | "multi-select";
  effort?: string;
  canNavigate: boolean;
  options: {
    id: string;
    label: string;
    description: string;
    selected: boolean;
    checked?: boolean;
  }[];
  actions: { id: string; label: string; cancel: boolean; key: HerdrKey }[];
  signature: string;
}

const heading =
  /^(?:Select|Choose) (?:a |the )?(?:mode|permission mode|approval mode|tools|options|features|theme|provider)$/i;
const labels: Record<string, string> = {
  Confirm: "确认选择",
  Select: "确认选择",
  Apply: "应用选择",
  Cancel: "取消",
  Close: "关闭",
  Exit: "关闭",
  Toggle: "切换当前项勾选",
  "Toggle selection": "切换当前项勾选",
};
const titleLabels: Record<string, string> = {
  mode: "选择模式",
  "permission mode": "选择权限模式",
  "approval mode": "选择审批模式",
  tools: "选择工具",
  options: "选择选项",
  features: "选择功能",
  theme: "选择主题",
  provider: "选择服务商",
};

// Specific provider grammars have priority. This fallback only claims a bounded,
// fully visible arrow list with a matching title AND an explicit hint footer.
// It never infers a shortcut or falls back from an unrecognised approval form.
export function readInteractionMenu(
  agent: string | null,
  text: Screen,
): InteractionMenu | null {
  if (!["codex", "claude", "claude-code"].includes(agent ?? "")) return null;
  const lines = menuLines(text);
  const model = modelMenuFromLines(agent, lines);
  if (model) return { ...model, kind: "model" };
  const start = lines.findLastIndex((line) => heading.test(line.trim()));
  if (start < 0 || lines.length - start > 65) return null;
  const region = lines.slice(start);
  const footer = readKeyHintFooter(region);
  if (
    !footer ||
    !/↑\s*\/?\s*↓\s+to navigate/i.test(footer.text) ||
    !footer.text
      .split(/\s+·\s+/)
      .every((part) =>
        /^(?:↑\s*\/?\s*↓ to navigate|Enter to (?:confirm|select|apply)|Esc to (?:cancel|exit|close)|Space to toggle(?: selection)?)$/i.test(
          part,
        ),
      )
  )
    return null;
  const keyMap: Record<string, HerdrKey> = { Enter: "enter", Escape: "esc" };
  const actions: InteractionMenu["actions"] = footer.actions.flatMap((a, i) => {
    const key = keyMap[a.keys[0] ?? ""];
    return key && a.keys.length === 1
      ? [
          {
            id: String(i),
            label: labels[a.label] ?? a.label,
            cancel: key === "esc",
            key,
          },
        ]
      : [];
  });
  // Space is supported by Herdr but intentionally absent from Collie's generic
  // key whitelist. Only this exact checkbox grammar earns the additional key.
  const toggle = footer.text
    .split(/\s+·\s+/)
    .some((part) => /^Space to toggle(?: selection)?$/i.test(part));
  const options: InteractionMenu["options"] = [];
  for (const line of region.slice(1, footer.startLine)) {
    if (!line.trim()) continue;
    const row =
      /^\s*([❯›>]?)\s*(?:(\d{1,2})\.\s+)?(?:\[([ xX])\]\s+)?(.+?)\s*$/u.exec(
        line,
      );
    if (
      !row ||
      (!row[2] && row[3] === undefined) ||
      (!row[1] && !/^\s{2,}\S/.test(line))
    )
      return null;
    if (toggle !== (row[3] !== undefined)) return null;
    const [label, ...description] = row[4]!.split(/\s{2,}/);
    // Do not reinterpret prose continuations or live input fields as options.
    if (
      !label ||
      /^(?:Type something|Tell (?:Claude|Codex)|[─━═])/i.test(label)
    )
      return null;
    options.push({
      id: row[2] ?? String(options.length),
      label,
      description: description.join(" "),
      selected: Boolean(row[1]),
      ...(toggle ? { checked: row[3]!.toLowerCase() === "x" } : {}),
    });
  }
  if (
    options.length < 2 ||
    options.length > 32 ||
    options.filter((o) => o.selected).length !== 1 ||
    new Set(options.map((o) => o.id)).size !== options.length ||
    !actions.some((a) => a.key === "enter") ||
    !actions.some((a) => a.key === "esc")
  )
    return null;
  if (toggle)
    actions.unshift({
      id: "92",
      label: labels.Toggle!,
      cancel: false,
      key: "space",
    });
  return {
    title:
      titleLabels[
        region[0]!
          .trim()
          .replace(/^(?:Select|Choose) (?:a |the )?/i, "")
          .toLowerCase()
      ] ?? region[0]!.trim(),
    kind: toggle ? "multi-select" : "select",
    canNavigate: true,
    options,
    actions,
    signature: region.join("\n"),
  };
}
