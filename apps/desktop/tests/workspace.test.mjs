import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import {
  canReply,
  matchList,
  nextPending,
  sessionKey,
  targetOf,
  verifiedApproval,
  reviewSummary,
} from "../src/sessions/model.ts";
import { plainScreen } from "../../mobile/src/herdr/screen.ts";

const a = {
  name: "Checkout",
  title: "Test a small screen",
  agent: "codex",
  backend: "herdr",
  pane_id: "lab/t5",
  terminal_id: "session-a",
  agent_status: "blocked",
};
const b = {
  ...a,
  agent: "claude-code",
  pane_id: "studio/t5",
  terminal_id: "session-b",
};
const c = {
  ...a,
  agent_status: "working",
  pane_id: "t2",
  terminal_id: "session-c",
};
test("search keeps full machine addresses and wraps between pending sessions only", () => {
  const rows = [c, b, a];
  assert.deepEqual(matchList(rows, "all", ""), [b, a, c]);
  assert.deepEqual(matchList(rows, "blocked", "STUDIO/t5  Claude  screen"), [
    b,
  ]);
  assert.deepEqual(matchList(rows, "working", "本机"), [c]);
  assert.deepEqual(rows, [c, b, a]);
  assert.equal(nextPending(rows, sessionKey(c)), b);
  assert.equal(nextPending(rows, sessionKey(b)), a);
  assert.equal(nextPending(rows, sessionKey(a)), b);
  assert.equal(nextPending([c], sessionKey(a)), undefined);
});
test("draft identity and wire addresses distinguish machines, backends and reused panes", () => {
  assert.deepEqual(targetOf("hub", a), {
    gateway_id: "hub",
    pane_id: "lab/t5",
    terminal_id: "session-a",
  });
  for (const other of [
    { pane_id: b.pane_id },
    { terminal_id: "replacement" },
    { backend: "rex" },
  ]) {
    assert.notEqual(sessionKey(a), sessionKey({ ...a, ...other }));
  }
  assert.notDeepEqual(targetOf("hub", a), targetOf("new-hub", a));
});
test("reply requires an idle Agent with a live screen and no question", () => {
  const idle = { ...a, agent_status: "idle" };
  const frame = { text: "Prompt" };
  assert.ok(canReply(idle, frame, "continue\nplease"));
  assert.ok(canReply({ ...idle, agent_status: "done" }, frame, "continue"));
  for (const other of [
    a,
    c,
    { ...idle, agent: null },
    { ...idle, agent_status: "unknown" },
  ])
    assert.ok(!canReply(other, frame, "continue"));
  for (const input of [" \n\t", "hi\u001b", "a".repeat(8001)])
    assert.ok(!canReply(idle, frame, input));
  for (const screen of [
    undefined,
    { ...frame, dialog: {} },
    { ...frame, menu: {} },
  ])
    assert.ok(!canReply(idle, screen, "continue"));
  const rex = { ...idle, backend: "rex" };
  assert.ok(canReply(rex, frame, "continue"));
  assert.ok(!canReply(rex, frame, "one\ntwo"));
});
test("desktop Codex approvals use the verified command and expose only the one-shot pair", () => {
  const question = "Would you like to run the following command?";
  const subject = "Environment: local\n\nReason: Test changes\n\n$ pnpm test";
  const text =
    question +
    "\n\n" +
    subject +
    "\n\n› 1. Yes, proceed (y)\n  2. No, and tell Codex what to do differently (esc)\n\nPress enter to confirm or esc to cancel";
  const dialog = {
    id: "consent",
    family: "permission",
    question,
    subject,
    options: [
      { id: "0", label: "Yes, proceed" },
      { id: "1", label: "No, and tell Codex what to do differently" },
    ],
  };
  const frame = { text, dialog };
  const approval = verifiedApproval(a, frame);
  assert.equal(approval.provider, "Codex");
  assert.equal(reviewSummary(approval.review).snippet, "pnpm test");
  assert.equal(verifiedApproval(c, frame), null);
  assert.equal(verifiedApproval({ ...a, backend: "rex" }, frame), null);
  assert.equal(
    verifiedApproval(a, {
      ...frame,
      text: text.replace("pnpm test", "pnpm lint"),
    }),
    null,
  );
  assert.equal(
    verifiedApproval(a, {
      ...frame,
      dialog: {
        ...dialog,
        options: [{ ...dialog.options[0], id: "2" }, dialog.options[1]],
      },
    }),
    null,
  );
});
test("Claude's four-row prompt keeps the two manual choices out of quick approval", () => {
  const text = readFileSync(
    new URL(
      "../../../protocol/fixtures/claude--v21314-core-permission--w60.txt",
      import.meta.url,
    ),
    "utf8",
  );
  const question = "Do you want to proceed?";
  const lines = plainScreen(text)
    .split("\n")
    .map((r) => r.trimEnd());
  const subject = lines
    .slice(
      0,
      lines.findLastIndex((row) => row.trim() === question),
    )
    .join("\n");
  const dialog = {
    id: "permission",
    family: "permission",
    question,
    subject,
    options: [
      { id: "0", label: "Yes" },
      { id: "1", label: "No" },
    ],
  };
  const approval = verifiedApproval(b, { text, dialog });
  assert.equal(approval.provider, "Claude Code");
  assert.equal(approval.allow.id, "0");
  assert.equal(approval.deny.id, "1");
  assert.deepEqual(
    approval.rules.map((r) => [r.id, r.supported]),
    [
      ["2", false],
      ["3", false],
    ],
  );
  assert.equal(
    verifiedApproval(b, { text: text.replace("4. No", "4. Yes"), dialog }),
    null,
  );
  assert.equal(
    verifiedApproval(b, { text, dialog: { ...dialog, id: "" } }),
    null,
  );
});
