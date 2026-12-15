import { expect, it } from "vitest";
import { HerdrController } from "./controller.ts";
import { connectionKey } from "./profiles.ts";
import type { HerdrFetch } from "./client.ts";

const origin = "http://100.80.10.20:8787";
const other = { name: "办公室", origin, token: "office-token" };
const legacy = JSON.stringify({ origin, token: "home-token" });
const signal = new AbortController().signal;

function fixture(raw: string | null = legacy) {
  const disk = new Map<string, string>();
  const state = {
    raw,
    failSave: false,
    reject: false,
    requests: [] as [string, string][],
    nextID: 0,
  };
  const fetch: HerdrFetch = async (url, init) => {
    const authorization = init.headers.Authorization!;
    state.requests.push([url, authorization]);
    if (state.reject) throw new Error("offline");
    const id = authorization === "Bearer office-token" ? "office" : "home";
    return {
      ok: true,
      status: 200,
      url,
      json: async () =>
        url.includes("/output?")
          ? { text: id }
          : {
              protocol: "t3-herdr-v1",
              gateway_id: id,
              agents: [
                {
                  pane_id: "remote/t1",
                  terminal_id: "same",
                  name: null,
                  title: null,
                  agent: "claude",
                  agent_status: "idle",
                },
              ],
            },
    };
  };
  const ports = {
    fetch,
    newID: () => String(++state.nextID),
    secrets: {
      read: async (key: string) => {
        expect(key).toBe(connectionKey);
        return state.raw;
      },
      write: async (key: string, value: string) => {
        expect(key).toBe(connectionKey);
        if (state.failSave) throw new Error("locked");
        state.raw = value;
      },
      remove: async (key: string) => {
        expect(key).toBe(connectionKey);
        state.raw = null;
      },
    },
    data: {
      read: async (key: string) => disk.get(key) ?? null,
      write: async (key: string, value: string) => {
        disk.set(key, value);
      },
      remove: async (key: string) => {
        disk.delete(key);
      },
    },
  };
  const start = async () => {
    const c = new HerdrController(ports);
    await c.load();
    return c;
  };
  return { start, state, disk, ports };
}

it("imports the original key without rewriting it and keeps its pending marker and preference scope", async () => {
  const { start, state, disk } = fixture();
  disk.set("herdr.pending.v1." + origin, "old-request");
  const c = await start();
  expect(c.getSnapshot()).toMatchObject({
    profileId: origin,
    profiles: [{ origin, id: origin }],
    pending: true,
  });
  expect(state.raw).toBe(legacy);
  expect(
    await c.saveProfile(
      { ...other, id: origin, name: "家里", token: "" },
      false,
      signal,
    ),
  ).toBe(true);
  expect(state.requests).toHaveLength(0);
  expect(await c.saveProfile(other, false, signal)).toBe(true);
  expect(c.getSnapshot().profiles).toHaveLength(2);
  expect(JSON.stringify(c.getSnapshot().profiles)).not.toContain("token");
  expect(state.requests).toHaveLength(0);
  const office = c.getSnapshot().profiles[1]!;
  expect(office.id).not.toBe(origin);
  expect(await c.switchProfile(office.id, signal)).toBe(true);
  expect(c.getSnapshot()).toMatchObject({
    pending: false,
    profileId: office.id,
    snapshot: { gateway_id: "office" },
  });
  expect(state.requests.at(-1)?.[1]).toBe("Bearer office-token");
  const restarted = await start();
  expect(restarted.getSnapshot().profileId).toBe(office.id);
  expect(await restarted.switchProfile(origin, signal)).toBe(true);
  expect(state.requests.at(-1)?.[1]).toBe("Bearer home-token");
  expect(restarted.getSnapshot()).toMatchObject({
    pending: true,
    profiles: [{ name: "家里" }, { name: "办公室" }],
  });
  expect(JSON.parse(state.raw!)).toMatchObject(JSON.parse(legacy));
  expect([...disk.keys()]).toEqual(["herdr.pending.v1." + origin]);
});

it("keeps the selected connection and settings on failed validation, aborted switch, or a Keychain failure", async () => {
  const { start, state } = fixture();
  const c = await start();
  const target = { ...other, origin: "http://100.80.10.21:8787" };
  expect(await c.saveProfile(target, false, signal)).toBe(true);
  const saved = state.raw;
  const id = c.getSnapshot().profiles[1]!.id;
  state.reject = true;
  expect(await c.switchProfile(id, signal)).toBe(false);
  expect(state.requests.at(-1)).toEqual([
    target.origin + "/api/herdr/agents",
    "Bearer office-token",
  ]);
  state.reject = false;
  expect(await c.switchProfile(id, AbortSignal.abort())).toBe(false);
  state.failSave = true;
  expect(await c.switchProfile(id, signal)).toBe(false);
  expect(await c.removeProfile(origin)).toBe(false);
  expect(c.getSnapshot()).toMatchObject({
    profileId: origin,
    connection: { origin },
    busy: false,
  });
  expect(state.raw).toBe(saved);
});

it("never reuses a saved token for a changed address, and never sends a credential to test an offline save", async () => {
  const { start, state } = fixture();
  const c = await start();
  const edit = { ...other, id: origin, origin: "http://100.80.10.55:8787" };
  expect(await c.saveProfile({ ...edit, token: "" }, true, signal)).toBe(false);
  expect(await c.saveProfile(edit, false, signal)).toBe(false);
  expect(state.raw).toBe(legacy);
  expect(state.requests).toHaveLength(0);
  expect(await c.saveProfile(edit, true, signal)).toBe(true);
  expect(state.requests).toEqual([
    [edit.origin + "/api/herdr/agents", "Bearer office-token"],
  ]);
});

it("deletes only the selected profile and never silently activates a different network", async () => {
  const { start, state } = fixture();
  const c = await start();
  await c.saveProfile(other, true, signal);
  const id = c.getSnapshot().profileId!;
  expect(await c.removeProfile(id)).toBe(true);
  const restored = await start();
  expect(restored.getSnapshot()).toMatchObject({
    profileId: null,
    connection: null,
    profiles: [{ id: origin }],
    snapshot: null,
    phase: "unpaired",
  });
  expect(state.raw).not.toContain(other.token);
  expect(state.requests).toHaveLength(1);
  expect(await restored.switchProfile(origin, signal)).toBe(true);
  expect(await restored.removeProfile(origin)).toBe(true);
  expect(state.raw).toBeNull();
});

it("can save the first profile offline and rejects unreadable stored data without leaking or overwriting it", async () => {
  const { start, state } = fixture(null);
  const c = await start();
  expect(await c.saveProfile(other, false, signal)).toBe(true);
  const reopened = await start();
  expect(reopened.getSnapshot().profileId).toBeNull();
  expect(reopened.getSnapshot().profiles).toHaveLength(1);
  expect(state.requests).toHaveLength(0);
  const broken = '{"token":"hidden"';
  state.raw = broken;
  const blocked = await start();
  expect(blocked.getSnapshot().error).not.toContain("hidden");
  expect(await blocked.saveProfile(other, true, signal)).toBe(false);
  expect(state.raw).toBe(broken);
});

it("discards delayed reads and resets the old terminal when switching networks", async () => {
  const { start, ports } = fixture();
  const c = await start();
  await c.sync(signal);
  c.select(c.getSnapshot().snapshot!.agents[0]!);
  await c.sync(signal);
  expect(c.getSnapshot().output).toBe("home");
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const original = ports.fetch;
  ports.fetch = async (url, init) => {
    if (url.includes("/output?")) {
      entered.resolve();
      await release.promise;
    }
    return original(url, init);
  };
  const poll = c.sync(signal);
  await entered.promise;
  await c.saveProfile(other, true, signal);
  release.resolve();
  await poll;
  expect(c.getSnapshot()).toMatchObject({
    output: "",
    context: "",
    history: null,
    dialog: null,
    inputReady: false,
    snapshot: { gateway_id: "office" },
  });
});
