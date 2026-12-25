import { it, expect } from "vitest";
import {
  frameLines,
  screenChange,
  screenReceiver,
  type Screen,
} from "./screenStream.ts";

const target = { gateway_id: "g", pane_id: "remote/t1", terminal_id: "abc" };
it("restores split UTF-8, mid-screen redraws and consecutive frames, clearing stale controls", () => {
  const frames: Screen[] = [];
  const lines = frameLines(screenReceiver("g", target, (f) => frames.push(f)));
  const text = "header".repeat(100) + "🌏审核" + " tail".repeat(100);
  const updated = text.replace("🌏审核", "🌐完成");
  const patch = screenChange(text, updated);
  expect(JSON.stringify(patch).length).toBeLessThan(100);
  const raw = new TextEncoder().encode(
    [
      JSON.stringify({
        ...target,
        seq: 1,
        text,
        dialog: {
          id: "q",
          family: "permission",
          question: "ok?",
          subject: "demo",
          options: [],
        },
      }),
      "",
      JSON.stringify({ ...target, seq: 2, ...patch }),
      "",
    ].join("\n"),
  );
  for (let i = 0; i < raw.length; i += 3) lines(raw.slice(i, i + 3));
  expect(frames[0]?.dialog?.id).toBe("q");
  expect(frames[1]).toEqual({ text: updated });
});
it("fails closed for other sessions, gateway replacement, sequence gaps and invalid edits", () => {
  const receive = screenReceiver("g", target, () => {});
  const frame = { ...target, seq: 1, text: "abc" };
  for (const extra of [
    { gateway_id: "old" },
    { pane_id: "t1" },
    { terminal_id: "other" },
    { seq: 3 },
    { text: undefined, patch: { at: 0, remove: 0, insert: "" } },
  ]) {
    expect(() => receive({ ...frame, ...extra })).toThrow();
  }
  receive(frame);
  expect(() =>
    receive({ ...target, seq: 2, patch: { at: 1, remove: 9, insert: "" } }),
  ).toThrow();
});
