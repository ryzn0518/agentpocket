import { expect, it } from "vitest";
import { terminalPreferenceKey, WorkspacePreferences } from "./preferences.ts";

it("preserves the latest draft and pins across restart while an older write is pending", async () => {
  let disk: string | null = null;
  let block = true;
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const storage = {
    read: async () => disk,
    write: async (_key: string, value: string) => {
      if (block) {
        block = false;
        entered.resolve();
        await release.promise;
      }
      disk = value;
    },
  };
  const prefs = new WorkspacePreferences(storage);
  await prefs.load();
  const local = terminalPreferenceKey("http://100.80.10.20:8787", "local");
  const remote = terminalPreferenceKey("http://100.80.10.20:8787", "remote/t1");
  const otherHost = terminalPreferenceKey("http://100.80.10.21:8787", "local");
  prefs.setDraft(local, "第一版");
  await entered.promise;
  prefs.setDraft(local, "最终草稿");
  prefs.setDraft(remote, "另一台机器");
  prefs.setDraft(otherHost, "另一个服务");
  prefs.togglePin(remote);
  release.resolve();
  await prefs.flush();
  const restored = new WorkspacePreferences(storage);
  await restored.load();
  expect(restored.getSnapshot()).toMatchObject({
    drafts: {
      [local]: "最终草稿",
      [remote]: "另一台机器",
      [otherHost]: "另一个服务",
    },
    pinned: [remote],
  });
  restored.setDraft(local, "");
  restored.togglePin(remote);
  await restored.flush();
  const reopened = new WorkspacePreferences(storage);
  await reopened.load();
  expect(reopened.getSnapshot().drafts[local]).toBeUndefined();
  expect(reopened.getSnapshot().drafts[remote]).toBe("另一台机器");
  expect(reopened.getSnapshot().pinned).toEqual([]);
});

it("keeps the draft in memory on storage failure and can save after storage recovers", async () => {
  let fail = true;
  let disk: string | null = null;
  const storage = {
    read: async () => disk,
    write: async (_key: string, value: string) => {
      if (fail) throw new Error("Disk full");
      disk = value;
    },
  };
  const prefs = new WorkspacePreferences(storage);
  await prefs.load();
  prefs.setDraft("terminal", "保留输入");
  await prefs.flush();
  expect(prefs.getSnapshot().drafts.terminal).toBe("保留输入");
  expect(prefs.getSnapshot().error).toMatch(/保存失败/);
  fail = false;
  prefs.setDraft("terminal", "恢复后保存");
  await prefs.flush();
  expect(prefs.getSnapshot().error).toBeNull();
  const restored = new WorkspacePreferences(storage);
  await restored.load();
  expect(restored.getSnapshot().drafts.terminal).toBe("恢复后保存");
});

it("migrates old drafts and pins, persists independent session colors and can restore defaults", async () => {
  let disk = JSON.stringify({
    drafts: { legacy: "已有草稿" },
    pinned: ["legacy"],
  });
  const store = {
    read: async () => disk,
    write: async (_key: string, value: string) => {
      disk = value;
    },
  };
  const prefs = new WorkspacePreferences(store);
  await prefs.load();
  expect(prefs.getSnapshot()).toMatchObject({
    theme: "dark",
    drafts: { legacy: "已有草稿" },
    pinned: ["legacy"],
    appearances: {},
  });
  const local = terminalPreferenceKey("http://100.80.10.20:8787", "t1");
  const other = terminalPreferenceKey("http://100.80.10.21:8787", "t1");
  prefs.setTheme("system");
  prefs.setAppearance(local, { preset: "blue", foreground: "#f0f0f0" });
  prefs.setAppearance(other, { preset: "green" });
  await prefs.flush();
  const reopened = new WorkspacePreferences(store);
  await reopened.load();
  expect(reopened.getSnapshot()).toMatchObject({
    theme: "system",
    drafts: { legacy: "已有草稿" },
    pinned: ["legacy"],
    appearances: {
      [local]: { preset: "blue", foreground: "#f0f0f0" },
      [other]: { preset: "green" },
    },
  });
  reopened.setAppearance(local, { preset: "default" });
  await reopened.flush();
  const restored = new WorkspacePreferences(store);
  await restored.load();
  expect(restored.getSnapshot().appearances[local]).toBeUndefined();
  expect(restored.getSnapshot().appearances[other]).toEqual({
    preset: "green",
  });
});

it("ignores invalid appearance fields without discarding valid drafts and pins", async () => {
  const prefs = new WorkspacePreferences({
    read: async () =>
      JSON.stringify({
        drafts: { old: "保留输入" },
        pinned: ["old"],
        theme: "invalid",
        appearances: {
          good: { preset: "blue", background: "bad" },
          broken: { preset: "missing" },
        },
      }),
    write: async () => {},
  });
  await prefs.load();
  expect(prefs.getSnapshot()).toMatchObject({
    theme: "dark",
    drafts: { old: "保留输入" },
    pinned: ["old"],
    appearances: { good: { preset: "blue" } },
    error: null,
  });
});
