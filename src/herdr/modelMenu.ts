import { plainScreen, type Screen } from "./screen.ts";
import { readKeyHintFooter } from "../vendor/collie/harness/menu-hints.ts";
import type { HerdrKey } from "./contracts.ts";

const titles =
  /^(?:Select (?:a |an )?(?:model(?: and reasoning effort)?|reasoning effort|effort(?: level)?)|Choose (?:a )?model)$/i;
const rowPattern = /^\s*([❯›>]?)\s*(\d{1,2})\.\s+(.+?)\s*$/u;
const translations: Record<string, string> = {
  Confirm: "确认选择",
  Select: "确认选择",
  Cancel: "取消",
  Exit: "关闭",
  "Set as default": "设为默认（影响新会话）",
  "Use for this session": "仅用于当前会话",
  "Use this session only": "仅用于当前会话",
  "Use for this session only": "仅用于当前会话",
  "Select reasoning effort": "下一步：选择推理强度",
};

// Uses Collie's MIT footer parser (licenses/collie-MIT.txt). Menu digits can
// change defaults, so rows only move a highlight; footer actions confirm it.
export function readModelMenu(agent: string | null, text: Screen) {
  if (!["codex", "claude", "claude-code"].includes(agent ?? "")) return null;
  return modelMenuFromLines(agent, menuLines(text));
}

export function menuLines(text: Screen) {
  const lines = plainScreen(text).split("\n");
  while (lines.length && !lines.at(-1)!.trim()) lines.pop();
  return lines;
}

export function modelMenuFromLines(agent: string | null, lines: string[]) {
  const start = lines.findLastIndex((line) => titles.test(line.trim()));
  if (start < 0 || lines.length - start > 65) return null;
  const region = lines.slice(start);
  const footer = readKeyHintFooter(region);
  // The shared footer reader accepts wrapped prose. Require the entire final
  // hint grammar here so a newly printed prompt cannot extend a cancel label.
  if (
    footer &&
    !footer.text
      .split(/\s+·\s+/)
      .every((part) =>
        /^(?:↑\s*\/?\s*↓ to navigate|Enter to (?:confirm|select(?: reasoning effort)?|set as default)|Esc to (?:cancel|exit|close)|s (?:to use (?:for )?this session(?: only)?|for this session only))$/i.test(
          part,
        ),
      )
  )
    return null;
  const codexFooter =
    agent === "codex" &&
    /^\s*Press enter to (select(?: reasoning effort)?|confirm),? (?:or )?esc to (?:exit|cancel)\.?\s*$/i.exec(
      region.at(-1)!,
    );
  const actions =
    footer?.actions ??
    (codexFooter
      ? [
          {
            label:
              codexFooter[1]!.toLowerCase() === "select reasoning effort"
                ? "Select reasoning effort"
                : "Confirm",
            keys: ["Enter"],
          },
          { label: "Cancel", keys: ["Escape"], cancel: true },
        ]
      : []);
  if (
    footer?.text
      .split(/\s+·\s+/)
      .some((part) => /^s for this session only$/i.test(part))
  )
    actions.push({ label: "Use for this session", keys: ["s"] });
  const keyMap: Record<string, HerdrKey> = {
    Enter: "enter",
    Escape: "esc",
    s: "s",
    Left: "left",
    Right: "right",
  };
  const mapped = actions.flatMap((action, i) => {
    const key = keyMap[action.keys[0] ?? ""];
    return key && action.keys.length === 1
      ? [
          {
            id: String(i),
            label: translations[action.label] ?? action.label,
            cancel: action.cancel ?? false,
            key,
          },
        ]
      : [];
  });
  if (
    !mapped.some((a) => a.key === "enter") ||
    !mapped.some((a) => a.key === "esc")
  )
    return null;
  const end = footer?.startLine ?? region.length - 1;
  const options: {
    id: string;
    label: string;
    description: string;
    selected: boolean;
  }[] = [];
  let effort: string | undefined;
  for (const line of region.slice(1, end)) {
    const effortRow =
      /^\s*[●◐◑◒◓◔◕○]?\s*(\w+)\s+effort\s+←\s*\/?\s*→\s+to adjust\s*$/iu.exec(
        line,
      );
    if (effortRow) {
      effort = effortRow[1];
      continue;
    }
    const match = rowPattern.exec(line);
    if (match) {
      const [label, ...description] = match[3]!.split(/\s{2,}/u);
      options.push({
        id: match[2]!,
        label: label!,
        description: description.join(" "),
        selected: Boolean(match[1]),
      });
    } else if (line.trim() && options.length) {
      // A new prompt or response makes the old menu non-actionable.
      if (/^\s*[❯›>●⏺]/u.test(line)) return null;
      if (!effort && !/^\s*(?:[↑↓←→]|Use (?:the )?arrow|[─━═])/iu.test(line))
        options.at(-1)!.description +=
          (options.at(-1)!.description ? " " : "") + line.trim();
    }
  }
  if (
    options.length < 2 ||
    options.length > 32 ||
    new Set(options.map((o) => o.id)).size !== options.length ||
    options.filter((o) => o.selected).length !== 1
  )
    return null;
  // This provider-specific numbered model grammar is an arrow list. Digits
  // may commit defaults, so moving and confirming remain separate operations.
  const canNavigate = true;
  if (effort) {
    mapped.push({ id: "90", label: "推理 −", cancel: false, key: "left" });
    mapped.push({ id: "91", label: "推理 +", cancel: false, key: "right" });
  }
  return {
    title:
      /effort/i.test(region[0]!) && !/model/i.test(region[0]!)
        ? "推理强度"
        : "选择模型",
    options,
    actions: mapped,
    ...(effort ? { effort } : {}),
    canNavigate,
    signature: region.join("\n"),
  };
}
