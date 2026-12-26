import type { HerdrDialog } from "../herdr/contracts.ts";
import { readDialog } from "../herdr/dialog.ts";
import { agentForApp } from "../herdr/presentation.ts";
import { plainScreen } from "../herdr/screen.ts";
import { terminalInput, type TerminalInput } from "../herdr/terminalInput.ts";
import { inputQuestion } from "../vendor/collie/harness/codex/approval.ts";

// A display-only projection of an already matched prompt. Never use the
// display strings to decide which option, command or prefix to send.
export interface CodexReview {
  title: "执行命令" | "修改文件" | "发送终端输入";
  environment: string;
  reason: string;
  code: string;
  // A framed terminal may include its explanation above the command.
  // Keep the complete body in code and use this only for the short preview.
  snippet?: string;
  clipped: boolean;
  input: TerminalInput | null;
  tools?: { count: number; text: string };
}

export function inputReview(input: TerminalInput): CodexReview {
  return {
    title: "发送终端输入",
    environment: input.info,
    reason: input.standardWarning
      ? "终端在沙箱外运行，会绕过受管网络代理。启动后，工作目录和终端状态可能已改变。"
      : input.warning,
    code: "",
    clipped: false,
    input,
  };
}

// Only a reading aid. Keep the original rows for inspection and never use
// the snippet, the environment or the line count to select an answer.
export function reviewSummary(review: CodexReview) {
  const { input, title, environment, code, clipped } = review;
  const scope = environment.replace(/^Environment:\s*/, "");
  const location = scope === "local" ? "" : scope;
  if (input) {
    const { lines, enter, standardWarning } = input;
    const parts = lines.map((line) => line.trim()).filter(Boolean);
    if (parts[0] === "{" && parts.length > 1) parts.shift();
    return {
      title: "向终端发送 " + lines.length + " 行",
      location,
      snippet: parts.length
        ? parts.slice(0, 2).join(" ↵ ") + (parts.length > 2 ? " …" : "")
        : enter
          ? "回车"
          : "空白输入",
      caution: [
        standardWarning ? "沙箱外" : input.warning,
        (enter || lines.length > 1) && "可能直接执行",
      ]
        .filter(Boolean)
        .join(" · "),
    };
  }
  return {
    title,
    location,
    snippet: review.snippet ?? code,
    caution: clipped ? "Codex 已折叠部分命令" : "",
  };
}

function actionMarker(subject: string, edit: boolean) {
  return (
    edit ? /^[ \t]*Destination:[ \t]+(?=\S)/m : /^[ \t]*\$[ \t]+(?=\S)/m
  ).exec(subject);
}
function actionReview(
  subject: string,
  edit: boolean,
  marker: RegExpExecArray,
): CodexReview {
  // Extract fields only above the first command / destination. All subsequent
  // lines, including apparent field names inside a heredoc, are literal.
  let detail = subject.slice(0, marker.index).trim();
  const environment = /^Environment:[ \t]+[^\n]+/.exec(detail)?.[0] ?? "";
  detail = detail.slice(environment.length).trimStart();
  const field = edit ? /^Description:[ \t]*/ : /^Reason:[ \t]*/;
  const reason = field.test(detail)
    ? detail
        .replace(field, "")
        .replace(
          /([\p{Script=Han}，。！？、])\n[ \t]+(?=\p{Script=Han})/gu,
          "$1",
        )
        .replace(/(\S)\n[ \t]+(?=\S)/gu, "$1 ")
    : detail;
  const code = subject.slice(marker.index + marker[0].length);
  return {
    title: edit ? "修改文件" : "执行命令",
    environment,
    reason:
      edit && reason === "Apply proposed file edits"
        ? "将修改以下文件"
        : reason,
    code,
    clipped:
      !edit && /\[(?:…|\.{3})[ \t]+\d+ lines?\]\s+\^a view all$/i.test(code),
    input: null,
  };
}

// Fold only contiguous tool records immediately before a verified request.
// A reply, a patch or an unrecognised line ends the group.
function previousOutput(rows: string[]) {
  let start = rows.length;
  let count = 0;
  while (start) {
    let i = start - 1;
    while (i >= 0 && !plainScreen(rows[i]!).trim()) i--;
    while (i >= 0 && /^\s{2,}[│└]/u.test(plainScreen(rows[i]!))) i--;
    if (
      i < 0 ||
      !/^[•●] (?:Ran|Running) \S/u.test(plainScreen(rows[i]!).trim())
    )
      break;
    count++;
    start = i;
  }
  const before = rows.slice(0, start).join("\n");
  const tools = count
    ? { count, text: plainScreen(rows.slice(start).join("\n")).trimEnd() }
    : undefined;
  return { before, tools };
}

// Match shortcuts against the current screen without shortening its text.
// The gateway, never the UI, owns the keystrokes.
export function codexChoices(
  agent: string | null | undefined,
  dialog: HerdrDialog | null,
  text: string,
) {
  if (
    !agent ||
    agentForApp(agent) !== "codex" ||
    dialog?.family !== "permission" ||
    !dialog.id ||
    dialog.options.length !== 2
  )
    return null;
  const parsed = readDialog("codex", text);
  if (
    parsed?.family !== "permission" ||
    parsed.question !== dialog.question ||
    parsed.subject !== dialog.subject ||
    !parsed.subject
  )
    return null;
  const [allow, deny] = dialog.options;
  if (
    !allow ||
    !deny ||
    !allow.id ||
    !deny.id ||
    allow.id === deny.id ||
    allow.label !== "Yes, proceed" ||
    deny.label !== "No, and tell Codex what to do differently" ||
    dialog.options.some(
      (o, i) => o.description || o.label !== parsed.options[i]?.label,
    )
  )
    return null;
  const edit =
    dialog.question === "Would you like to make the following edits?";
  const input = terminalInput(dialog.question, dialog.subject);
  if (
    !input &&
    !edit &&
    dialog.question !== "Would you like to run the following command?"
  )
    return null;
  const marker = input ? null : actionMarker(dialog.subject, edit);
  if (!input && !marker) return null;
  if (input && (dialog.rules?.length || parsed.ruleRows.length)) return null;
  const rows = text.split("\n");
  while (rows.length && !plainScreen(rows.at(-1)!).trim()) rows.pop();
  const start = rows.length - parsed.signature.split("\n").length;
  if (start < 0 || plainScreen(rows[start]!).trim() !== dialog.question)
    return null;
  const rules = parsed.ruleRows.map(({ id, label, keys, prefix }) => {
    const matches = dialog.rules?.filter((rule) => rule.id === id);
    const supported =
      !!keys &&
      id !== allow.id &&
      id !== deny.id &&
      matches?.length === 1 &&
      matches[0]?.label === label;
    return {
      id,
      label,
      supported,
      scope: prefix
        ? `今后以以下内容开头的命令将不再询问：\n${prefix}`
        : edit && keys
          ? "今后对这些文件的修改将不再询问。"
          : label,
    };
  });
  return {
    rules,
    input,
    marker,
    edit,
    rows,
    start,
    promptRows: rows.length - start,
    allow,
    deny,
  };
}

// The Mac workspace has a separate command preview. Mobile mirrors the
// original terminal and only needs the verified choices above.
export function codexApproval(
  agent: string | null | undefined,
  dialog: HerdrDialog | null,
  text: string,
) {
  const match = codexChoices(agent, dialog, text);
  if (!match || !dialog) return null;
  const { input, marker, edit, rows, start, ...choices } = match;
  const review = input
    ? inputReview(input)
    : marker && actionReview(dialog.subject, edit, marker);
  if (!review) return null;
  return {
    ...choices,
    input,
    review: { ...review, ...previousOutput(rows.slice(0, start)) },
    title: review.title,
  };
}

// A legacy gateway has no dialog ID for terminal input. A local parse can
// reveal the manual keyboard but must never create actionable answers.
export function legacyInputPreview(
  agent: string | null | undefined,
  text: string,
) {
  if (agent !== "codex" || !text.includes("Input:")) return null;
  if (text.includes(inputQuestion)) {
    const parsed = readDialog(agent, text);
    if (parsed) return terminalInput(parsed.question, parsed.subject);
  }
  // A tall prompt may push its heading above the captured viewport.
  // Keep the exact warning and footer as anchors for a read-only preview.
  const plain = plainScreen(text).trimEnd();
  const footer =
    /\n[ \t]*(?:›[ \t]*)?1\. Yes, proceed \(y\)[ \t]*\n[ \t]*(?:›[ \t]*)?2\. No, and tell Codex what to do differently \(esc\)[ \t]*\n(?:[ \t]*\n){0,2}[ \t]*Press enter to confirm or esc to cancel$/u.exec(
      plain,
    );
  if (!footer) return null;
  const body = plain.slice(0, footer.index);
  const start = body.lastIndexOf("Reason: Send input to an existing terminal.");
  if (start < 0) return null;
  const preview = terminalInput(inputQuestion, body.slice(start).trimEnd());
  return preview?.standardWarning ? preview : null;
}
