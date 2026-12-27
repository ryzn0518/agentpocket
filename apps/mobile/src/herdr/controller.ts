import { screenStream, type Screen } from "./screenStream.ts";
import { sessionCapabilities } from "./presentation.ts";
import { terminalChoices, type TerminalDigit } from "./terminalChoices.ts";
import * as Schema from "effect/Schema";
import { delay } from "./delay.ts";
import {
  connectionKey,
  encodeProfiles,
  readProfiles,
  profileSummary,
  upsertProfile,
  type ProfileBook,
  type ProfileInput,
  type ProfileSummary,
} from "./profiles.ts";
import {
  type HerdrConnection,
  type HerdrAgent,
  HerdrSnapshot,
  type HerdrKey,
  HerdrDialog,
  HerdrMenu,
  type HerdrMenuInput,
} from "./contracts.ts";
import { HerdrClient, HerdrRequestError, type HerdrFetch } from "./client.ts";
import { maxImageBytes, validImageSize, type SessionImage } from "./images.ts";
import { olderRows } from "./scrollback.ts";
import { attachmentChunkBytes, type UploadReceipt } from "./uploads.ts";
import {
  maxTextFileBytes,
  utf8ByteLength,
  type SessionFiles,
  type TextFile,
} from "./files.ts";

interface Storage {
  read(key: string): Promise<string | null>;
  write(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

interface State {
  connection: HerdrConnection | null;
  profileId: string | null;
  profiles: ProfileSummary[];
  snapshot: HerdrSnapshot | null;
  selected: HerdrAgent | null;
  output: string;
  preview: string;
  // Live output and dialogs always come from a screen-only read.
  context: string;
  history: string | null;
  historyChanged: boolean;
  historyExhausted: boolean;
  historyError: string | null;
  historyLines: number;
  loadingHistory: boolean;
  dialog: HerdrDialog | null;
  menu: HerdrMenu | null;
  inputReady: boolean;
  pending: boolean;
  busy: boolean;
  phase: "loading" | "unpaired" | "ready" | "offline";
  error: string | null;
}

const pendingKey = (id: string) => `herdr.pending.v1.${id}`;
const sameSnapshot = Schema.toEquivalence(HerdrSnapshot);
const sameDialog = Schema.toEquivalence(Schema.NullOr(HerdrDialog));
const sameMenu = Schema.toEquivalence(Schema.NullOr(HerdrMenu));
const emptyScrollback = {
  context: "",
  history: null,
  historyChanged: false,
  historyExhausted: false,
  historyError: null,
  historyLines: 0,
  loadingHistory: false,
};
const initialState: State = {
  connection: null,
  profileId: null,
  profiles: [],
  snapshot: null,
  selected: null,
  output: "",
  preview: "",
  ...emptyScrollback,
  dialog: null,
  menu: null,
  inputReady: false,
  pending: false,
  busy: false,
  phase: "loading",
  error: null,
};

function address(agent: HerdrAgent) {
  return JSON.stringify([
    agent.backend,
    agent.terminal_id,
    agent.pane_id,
    agent.agent,
  ]);
}

// Sync failures can contain terminal data in a decoder error. Only display
// a diagnosis supported by the HTTP response, never the response body.
function syncError(error: unknown) {
  if (error instanceof HerdrRequestError) {
    switch (error.status) {
      case 401:
      case 403:
        return "Hub 拒绝了连接。请在设置里检查令牌或重新扫码。";
      case 409:
        return "窗口已变化，请刷新会话列表。";
      case 429:
        return "Hub 正忙，稍后会自动重试。";
      case 502:
        return "已连上 Hub，请检查电脑上的终端服务。";
      default:
        return `Hub 暂时无法读取会话（HTTP ${error.status}）。`;
    }
  }
  if (error instanceof Error && error.name === "TimeoutError")
    return "读取超时。请检查 Hub 和两端的 NetBird 连接。";
  return "暂时无法读取会话。请检查 Hub 和两端的 NetBird 连接。";
}
function readScreen(
  client: HerdrClient,
  agent: HerdrAgent,
  signal: AbortSignal,
) {
  return client.output(agent, signal).then(
    (output) => ({ output }),
    (error: unknown) => ({ error }),
  );
}

type PreparedScreen = {
  key: string;
  request: AbortController;
  timer: ReturnType<typeof setTimeout>;
} & (
  | { screen: ReturnType<typeof readScreen> }
  | { gateway: string; start(publish: (output: Screen) => void): Promise<void> }
);

export class HerdrController {
  private opening: number | null = null;
  // RAM only. Never cache actionable dialogs, menu IDs or keys.
  private frames = new Map<string, { text: string; expires: number }>();
  private subscription: AbortController | null = null;
  private warming: AbortController | null = null;
  private retryStreamAt = 0;
  get following() {
    return this.subscription !== null;
  }
  suspendScreens() {
    this.stopReads();
    this.cancelPreparation();
    if (this.state.selected)
      this.update({ inputReady: false, dialog: null, menu: null });
  }
  private cancelSync() {
    this.queuedSync = null;
    this.syncing?.controller.abort();
  }
  private stopReads() {
    this.cancelSync();
    this.pauseScreens();
  }
  private pauseScreens() {
    this.warming?.abort();
    this.warming = null;
    this.subscription?.abort();
    this.subscription = null;
  }
  private remember(key: string, text: string) {
    this.frames.delete(key);
    if (!text.trim() || this.state.pending) return;
    this.frames.set(key, {
      text: text.slice(-32768),
      expires: Date.now() + 15 * 60_000,
    });
    if (this.frames.size > 24)
      this.frames.delete(this.frames.keys().next().value!);
  }
  private warmScreens(client: HerdrClient, snapshot: HerdrSnapshot) {
    if (
      this.warming ||
      this.state.busy ||
      this.state.pending ||
      !snapshot.capabilities?.includes(screenStream)
    )
      return;
    const selected = this.state.selected;
    // Bound the working set before checking the cache. Otherwise a large
    // roster evicts recent screens in a continuous prefetch loop.
    const targets = snapshot.agents
      .filter(
        (a) =>
          a.agent &&
          a.terminal_id !== selected?.terminal_id &&
          (!selected || a.agent_status === "blocked"),
      )
      .sort(
        (a, b) =>
          Number(b.agent_status === "blocked") -
          Number(a.agent_status === "blocked"),
      )
      .slice(0, 8)
      .filter((a) => !this.frames.has(address(a)))
      .slice(0, 4);
    if (!targets.length) return;
    const request = new AbortController();
    this.warming = request;
    void client
      .previews(
        {
          gateway_id: snapshot.gateway_id,
          targets: targets.map(({ terminal_id, pane_id }) => ({
            terminal_id,
            pane_id,
          })),
        },
        request.signal,
      )
      .then((reply) => {
        const current = this.state.snapshot;
        if (
          request.signal.aborted ||
          current?.gateway_id !== snapshot.gateway_id ||
          reply.gateway_id !== snapshot.gateway_id
        )
          return;
        for (const frame of reply.frames) {
          const agent = targets.find(
            (a) =>
              a.terminal_id === frame.terminal_id &&
              a.pane_id === frame.pane_id,
          );
          if (
            !agent ||
            !current.agents.some((a) => address(a) === address(agent))
          )
            continue;
          const key = address(agent);
          if (!this.frames.has(key)) this.remember(key, frame.text);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (this.warming === request) this.warming = null;
      });
  }

  private follow(client: HerdrClient, agent: HerdrAgent, gateway: string) {
    const warm = this.preparing;
    const prepared =
      warm &&
      "start" in warm &&
      warm.key === address(agent) &&
      warm.gateway === gateway
        ? warm
        : null;
    if (prepared) {
      this.preparing = null;
      clearTimeout(prepared.timer);
    } else this.cancelPreparation();
    const request = prepared?.request ?? new AbortController();
    let receivedFrame = false;
    this.subscription = request;
    this.update({ inputReady: false, dialog: null, menu: null });
    const current = () =>
      this.subscription === request &&
      this.state.snapshot?.gateway_id === gateway &&
      this.state.selected &&
      address(this.state.selected) === address(agent);
    const disconnected = () => {
      if (!current()) return;
      this.subscription = null;
      // An event can be refreshing every machine while this window stalls.
      // Preempt that read, never the event subscription or a pending write.
      this.cancelSync();
      this.retryStreamAt = Date.now() + 15000;
      this.opening = this.generation;
      if (receivedFrame) {
        this.update({
          inputReady: false,
          dialog: null,
          menu: null,
          phase: "offline",
          error: "正在重新连接窗口…",
        });
      }
      void this.sync(request.signal);
    };
    const publish = (output: Screen) => {
      if (!current()) return;
      receivedFrame = true;
      this.publish(agent, output);
    };
    const stream = prepared
      ? prepared.start(publish)
      : client.follow(gateway, agent, request.signal, publish);
    void stream.then(disconnected, disconnected);
  }
  private preparing: PreparedScreen | null = null;
  cancelPreparation() {
    if (this.preparing) {
      clearTimeout(this.preparing.timer);
      this.preparing.request.abort();
      this.preparing = null;
    }
  }
  // Overlap the screen read with the finger-down gesture. Only a committed
  // selection can use it, after verifying the gateway identity.
  prepare(agent: HerdrAgent) {
    if (this.preparing?.key === address(agent)) return;
    this.cancelPreparation();
    const { connection, phase, busy, snapshot, selected } = this.state;
    if (
      !connection ||
      phase !== "ready" ||
      busy ||
      selected?.terminal_id === agent.terminal_id ||
      !snapshot?.agents.includes(agent)
    )
      return;
    const request = new AbortController();
    const client = new HerdrClient(connection, this.ports.fetch);
    const retire = () => {
      if (this.preparing?.request === request) this.cancelPreparation();
    };
    const base = {
      key: address(agent),
      request,
      timer: setTimeout(retire, 900),
    };
    if (
      snapshot.capabilities?.includes(screenStream) &&
      Date.now() >= this.retryStreamAt
    ) {
      const gateway = snapshot.gateway_id;
      let resume!: () => void;
      const selected = new Promise<void>((resolve) => {
        resume = resolve;
      });
      let deliver!: (output: Screen) => void;
      const live = client.follow(
        gateway,
        agent,
        request.signal,
        (output) => deliver(output),
        selected,
      );
      this.preparing = {
        ...base,
        gateway,
        start(publish) {
          deliver = publish;
          resume();
          return live;
        },
      };
      void live.then(retire, retire);
      return;
    }
    const screen = readScreen(client, agent, request.signal);
    // Discard a failed speculative read before the tap is committed. Once
    // handed off, use the normal timeout instead of retrying it a second time.
    void screen.then((result) => {
      if ("error" in result) retire();
    });
    this.preparing = { ...base, screen };
  }
  private screen(client: HerdrClient, agent: HerdrAgent, signal: AbortSignal) {
    const warm = this.preparing;
    if (!warm || warm.key !== address(agent) || !("screen" in warm))
      return readScreen(client, agent, signal);
    this.preparing = null;
    clearTimeout(warm.timer);
    const cancel = () => warm.request.abort();
    signal.addEventListener("abort", cancel, { once: true });
    return warm.screen.finally(() =>
      signal.removeEventListener("abort", cancel),
    );
  }

  // A stalled connection shouldn't cost a full 15 s on the first frame.
  // Race at most one more GET, never a write, history read or background poll.
  private async firstScreen(
    client: HerdrClient,
    agent: HerdrAgent,
    signal: AbortSignal,
  ) {
    const generation = this.generation;
    const reads = new AbortController();
    const cancel = () => reads.abort();
    signal.addEventListener("abort", cancel, { once: true });
    try {
      const first = this.screen(client, agent, reads.signal);
      const early = await Promise.race([first, delay(1500, reads.signal)]);
      if (reads.signal.aborted || generation !== this.generation) return first;
      if (early) {
        // A broken keep-alive connection can also fail immediately. Never
        // repeat a gateway refusal or a response that failed validation.
        if ("error" in early && early.error instanceof TypeError)
          return readScreen(client, agent, signal);
        return early;
      }
      const second = readScreen(client, agent, reads.signal);
      return await Promise.race([
        first,
        second.then((result) =>
          "error" in result && !(result.error instanceof HerdrRequestError)
            ? first
            : result,
        ),
      ]);
    } finally {
      signal.removeEventListener("abort", cancel);
      cancel();
    }
  }

  private state = initialState;
  private readonly listeners = new Set<() => void>();
  private generation = 0;
  // A write or session switch invalidates the previous poll. Its network
  // response must neither delay a fresh screen nor release a newer poll.
  private syncing: { generation: number; controller: AbortController } | null =
    null;
  private syncNumber = 0;
  private queuedSync: AbortSignal | null = null;
  private historyRequest = 0;
  private readonly ports: {
    fetch: HerdrFetch;
    secrets: Storage;
    data: Storage;
    newID(): string;
  };
  constructor(ports: HerdrController["ports"]) {
    this.ports = ports;
  }
  readonly getSnapshot = () => this.state;
  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  private update(patch: Partial<State>) {
    const keys = Object.keys(patch) as (keyof State)[];
    if (keys.every((key) => patch[key] === this.state[key])) return;
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }
  private fail(error: unknown) {
    this.update({
      error:
        error instanceof Error
          ? error.message
          : "暂时无法连接，请检查 NetBird。",
    });
  }
  async load() {
    const generation = this.generation;
    try {
      const book = readProfiles(await this.ports.secrets.read(connectionKey));
      const active = book.profiles.find((p) => p.id === book.activeId);
      const pending = active
        ? Boolean(await this.ports.data.read(pendingKey(active.id)))
        : false;
      if (generation !== this.generation) return;
      this.update({
        ...profileSummary(book),
        connection: active
          ? { origin: active.origin, token: active.token }
          : null,
        pending,
        phase: active ? "offline" : "unpaired",
      });
    } catch (error) {
      if (generation === this.generation) {
        this.update({ phase: "unpaired" });
        this.fail(error);
      }
    }
  }
  connect(origin: string, token: string, signal: AbortSignal) {
    return this.saveProfile({ origin, token, name: "" }, true, signal);
  }
  saveProfile(input: ProfileInput, activate: boolean, signal: AbortSignal) {
    return this.changeProfiles(
      (book) => {
        const { profile, profiles, credentialsChanged } = upsertProfile(
          book,
          input,
          this.ports.newID,
        );
        if (!activate && profile.id === book.activeId && credentialsChanged)
          throw new Error("修改当前服务器或令牌时，请先验证连接。");
        return {
          ...book,
          profiles,
          activeId: activate ? profile.id : book.activeId,
        };
      },
      activate,
      signal,
    );
  }
  switchProfile(id: string, signal: AbortSignal) {
    return this.changeProfiles(
      (book) => ({ ...book, activeId: id }),
      true,
      signal,
    );
  }
  removeProfile(id: string) {
    return this.changeProfiles(
      (book) => ({
        ...book,
        profiles: book.profiles.filter((p) => p.id !== id),
        activeId: book.activeId === id ? null : book.activeId,
      }),
      false,
      new AbortController().signal,
    );
  }
  private async changeProfiles(
    change: (book: ProfileBook) => ProfileBook,
    activate: boolean,
    signal: AbortSignal,
  ) {
    if (this.state.busy || signal.aborted) return false;
    const generation = ++this.generation;
    this.stopReads();
    this.retryStreamAt = 0;
    this.cancelPreparation();
    this.frames.clear();
    this.update({ busy: true, error: null, loadingHistory: false });
    try {
      const raw = await this.ports.secrets.read(connectionKey);
      if (raw === null && this.state.profiles.length)
        throw new Error("连接配置暂时不可用，请稍后再试。");
      const book = change(readProfiles(raw));
      if (signal.aborted || generation !== this.generation) return false;
      const active = book.profiles.find((p) => p.id === book.activeId);
      let patch: Partial<State> = {};
      if (activate) {
        if (!active) throw new Error("未找到已保存的连接。");
        const connection = { origin: active.origin, token: active.token };
        const snapshot = await new HerdrClient(
          connection,
          this.ports.fetch,
        ).agents(signal);
        const pending = Boolean(
          await this.ports.data.read(pendingKey(active.id)),
        );
        patch = {
          ...initialState,
          connection,
          snapshot,
          pending,
          selected: snapshot.agents[0] ?? null,
          phase: "ready",
        };
      } else if (!active) {
        patch = { ...initialState, phase: "unpaired" };
      }
      if (signal.aborted || generation !== this.generation) return false;
      if (book.profiles.length)
        await this.ports.secrets.write(connectionKey, encodeProfiles(book));
      else await this.ports.secrets.remove(connectionKey);
      this.update({ ...patch, ...profileSummary(book), busy: true });
      return true;
    } catch (error) {
      if (!signal.aborted && generation === this.generation) this.fail(error);
      return false;
    } finally {
      if (generation === this.generation) this.update({ busy: false });
    }
  }
  select(agent: HerdrAgent | null) {
    if (this.state.busy) return;
    if (
      agent &&
      this.state.selected &&
      address(agent) === address(this.state.selected)
    )
      return;
    ++this.generation;
    this.stopReads();
    const key = agent && address(agent);
    this.opening =
      agent &&
      this.state.phase === "ready" &&
      this.state.snapshot?.agents.includes(agent)
        ? this.generation
        : null;
    if (this.preparing?.key !== key) this.cancelPreparation();
    const frame = key ? this.frames.get(key) : undefined;
    this.update({
      selected: agent,
      preview:
        frame && frame.expires > Date.now() && !this.state.pending
          ? frame.text
          : "",
      output: "",
      ...emptyScrollback,
      dialog: null,
      menu: null,
      inputReady: false,
      error: null,
    });
  }
  // A deliberate refresh must work even while a previous native read is
  // stuck. Keep the event watcher, draft and pending-receipt guard intact.
  async refresh(signal: AbortSignal) {
    if (signal.aborted || this.state.busy || !this.state.connection) return;
    this.suspendScreens();
    this.retryStreamAt = 0;
    this.opening = this.state.selected ? this.generation : null;
    await this.sync(signal);
  }
  async sync(parent: AbortSignal) {
    const { connection } = this.state;
    const generation = this.generation;
    if (
      !connection ||
      this.state.busy ||
      parent.aborted ||
      (this.syncing?.generation === generation &&
        !this.syncing.controller.signal.aborted)
    )
      return;
    ++this.syncNumber;
    const controller = new AbortController();
    const signal = controller.signal;
    const cancel = () => controller.abort();
    parent.addEventListener("abort", cancel, { once: true });
    const request = { generation, controller };
    this.syncing = request;
    const current = () => generation === this.generation && !signal.aborted;
    try {
      const client = new HerdrClient(connection, this.ports.fetch);
      const { selected: previous, snapshot: last } = this.state;
      // /output already verifies the full address and process identity on
      // both backends. On entry check the gateway without scanning every
      // machine. Normal polls and events still refresh the complete roster.
      let screen: ReturnType<typeof readScreen> | null;
      let fresh: HerdrSnapshot;
      if (
        previous &&
        last?.capabilities?.includes(screenStream) &&
        Date.now() >= this.retryStreamAt &&
        last.agents.some((a) => address(a) === address(previous))
      ) {
        if (!this.subscription) {
          this.opening = null;
          this.follow(client, previous, last.gateway_id);
          this.warmScreens(client, last);
          return;
        }
        // The live stream owns the screen. Events only refresh the roster.
        screen = null;
        fresh = await client.agents(signal);
      } else if (this.opening === generation && previous && last) {
        screen = this.firstScreen(client, previous, signal);
        const health = await client.health(signal).catch(() => null);
        if (!current()) return;
        const verified =
          health?.gateway_id === last.gateway_id && "output" in (await screen);
        if (!current()) return;
        this.opening = null;
        // A legacy gateway or vanished process needs an authoritative lookup.
        fresh = verified ? last : await client.agents(signal);
      } else {
        const facts = client.agents(signal);
        screen = previous ? this.screen(client, previous, signal) : null;
        fresh = await facts;
      }
      if (!current()) return;
      const snapshot = last && sameSnapshot(last, fresh) ? last : fresh;
      const selected = previous
        ? (snapshot.agents.find(
            (agent) =>
              agent.pane_id === previous.pane_id &&
              agent.terminal_id === previous.terminal_id &&
              agent.backend === previous.backend,
          ) ?? null)
        : null;
      const reset =
        (previous && !selected) || snapshot.gateway_id !== last?.gateway_id;
      if (reset) {
        ++this.historyRequest;
        this.pauseScreens();
        this.frames.clear();
        this.cancelPreparation();
      } else if (this.frames.size) {
        const valid = new Set(snapshot.agents.map(address));
        for (const [key, frame] of this.frames)
          if (!valid.has(key) || frame.expires <= Date.now())
            this.frames.delete(key);
      }
      this.update({
        snapshot,
        selected,
        // A successful list does not mean the selected pane is readable.
        // Keep a stable offline notice until the screen itself recovers.
        ...(!selected || !screen || reset
          ? { error: null, phase: "ready" as const }
          : {}),
        ...(reset
          ? {
              ...emptyScrollback,
              output: "",
              preview: "",
              dialog: null,
              menu: null,
              inputReady: false,
            }
          : {}),
      });
      if (!current()) return;
      this.warmScreens(client, snapshot);
      if (reset && selected && !screen) {
        this.queuedSync = parent;
        return;
      }
      if (!selected || !screen) return;
      const result = reset
        ? { output: await client.output(selected, signal) }
        : await screen;
      if ("error" in result) throw result.error;
      const { output } = result;
      if (!current()) return;
      this.publish(selected, output);
    } catch (error) {
      if (current() && !this.subscription) {
        this.update({
          phase: "offline",
          inputReady: false,
          dialog: null,
          menu: null,
          error: syncError(error),
        });
      }
    } finally {
      parent.removeEventListener("abort", cancel);
      // A failed roster may have left a parallel output read behind.
      controller.abort();
      if (this.syncing === request) {
        this.syncing = null;
        const queued = this.queuedSync;
        this.queuedSync = null;
        if (queued && !queued.aborted) await this.sync(queued);
      }
    }
  }
  private publish(selected: HerdrAgent, output: Screen) {
    const {
      output: oldText,
      context,
      history,
      historyChanged,
      dialog,
      menu,
    } = this.state;
    const changed = oldText !== output.text;
    const sameTop =
      !context ||
      !changed ||
      oldText.split("\n", 3).join("\n") ===
        output.text.split("\n", 3).join("\n");
    const nextDialog = output.dialog ?? null;
    const nextMenu = output.menu ?? null;
    this.remember(address(selected), output.text);
    this.update({
      phase: "ready",
      error: null,
      preview: "",
      output: output.text,
      context: sameTop ? context : "",
      dialog: sameDialog(dialog, nextDialog) ? dialog : nextDialog,
      menu: sameMenu(menu, nextMenu) ? menu : nextMenu,
      inputReady: history === null,
      historyChanged: history !== null && (historyChanged || changed),
    });
  }
  async syncAfterChange(signal: AbortSignal, debounceMs = 0) {
    // A poll started after the event covers it. An older in-flight read
    // still needs a follow-up, even if it finished during the delay.
    const before = this.syncNumber;
    if (debounceMs) await delay(debounceMs, signal);
    if (signal.aborted || before !== this.syncNumber) return;
    if (
      this.syncing?.generation === this.generation &&
      !this.syncing.controller.signal.aborted
    ) {
      this.queuedSync = signal;
      return;
    }
    return this.sync(signal);
  }
  async waitForChanges(cursor: string, signal: AbortSignal) {
    const { connection, snapshot } = this.state;
    if (!connection || !snapshot?.capabilities?.includes("terminal-events-v1"))
      return null;
    const notice = await new HerdrClient(connection, this.ports.fetch).events(
      cursor,
      signal,
    );
    if (signal.aborted || connection !== this.state.connection) return null;
    return {
      ...notice,
      changed:
        notice.changed || notice.gateway_id !== this.state.snapshot?.gateway_id,
    };
  }
  private fileTarget() {
    const { connection, snapshot, selected } = this.state;
    if (
      !connection ||
      !selected ||
      !snapshot ||
      !(
        sessionCapabilities(this.state).includes("terminal-text-files-v1") ||
        sessionCapabilities(this.state).includes("terminal-images-v1")
      )
    )
      throw new Error("当前连接不支持会话文件，请更新电脑端服务后重连。");
    return { connection, selected, gatewayID: snapshot.gateway_id };
  }
  private checkFileTarget(
    target: ReturnType<HerdrController["fileTarget"]>,
    signal: AbortSignal,
    result: { gateway_id: string; pane_id: string; terminal_id: string },
  ) {
    if (
      signal.aborted ||
      target.connection !== this.state.connection ||
      target.selected.terminal_id !== this.state.selected?.terminal_id ||
      this.state.snapshot?.gateway_id !== target.gatewayID ||
      result.gateway_id !== target.gatewayID ||
      result.terminal_id !== target.selected.terminal_id ||
      result.pane_id !== target.selected.pane_id
    )
      throw new Error("会话或连接已变化，请重新打开文件列表。");
  }
  async listFiles(signal: AbortSignal): Promise<SessionFiles> {
    const target = this.fileTarget();
    const result = await new HerdrClient(
      target.connection,
      this.ports.fetch,
    ).files(target.selected, signal);
    this.checkFileTarget(target, signal, result);
    return result;
  }
  async readFile(fileID: string, signal: AbortSignal): Promise<TextFile> {
    const target = this.fileTarget();
    const result = await new HerdrClient(
      target.connection,
      this.ports.fetch,
    ).readFile(
      {
        gateway_id: target.gatewayID,
        pane_id: target.selected.pane_id,
        terminal_id: target.selected.terminal_id,
        file_id: fileID,
      },
      signal,
    );
    this.checkFileTarget(target, signal, result);
    if (
      result.file.id !== fileID ||
      result.bytes < 0 ||
      result.bytes > maxTextFileBytes ||
      utf8ByteLength(result.text) !== result.bytes
    )
      throw new Error("文件内容不完整或过大，未保存。");
    return result;
  }
  async readImage(fileID: string, signal: AbortSignal): Promise<SessionImage> {
    const target = this.fileTarget();
    const result = await new HerdrClient(
      target.connection,
      this.ports.fetch,
    ).image(
      {
        gateway_id: target.gatewayID,
        pane_id: target.selected.pane_id,
        terminal_id: target.selected.terminal_id,
        file_id: fileID,
      },
      signal,
    );
    this.checkFileTarget(target, signal, result);
    const padding = result.data.endsWith("==")
      ? 2
      : result.data.endsWith("=")
        ? 1
        : 0;
    if (
      result.file.id !== fileID ||
      result.bytes > maxImageBytes ||
      result.bytes <= 0 ||
      result.data.length % 4 ||
      (result.data.length / 4) * 3 - padding !== result.bytes ||
      !/^[A-Za-z0-9+/]*={0,2}$/.test(result.data) ||
      !validImageSize(result.width, result.height)
    )
      throw new Error("图片不完整或尺寸过大，请重试。");
    return result;
  }
  // A best-effort first page makes short screens scrollable. This is
  // independent of polling, so a slow scrollback never blocks live input.
  async prefetchHistory(signal: AbortSignal) {
    const { connection, selected, output, history } = this.state;
    if (
      !connection ||
      !selected ||
      this.state.context ||
      signal.aborted ||
      history !== null ||
      !output ||
      !sessionCapabilities(this.state).includes("terminal-history-v1")
    )
      return;
    const request = ++this.historyRequest;
    const generation = this.generation;
    try {
      const capture = await new HerdrClient(
        connection,
        this.ports.fetch,
      ).output(selected, signal, 200);
      if (
        signal.aborted ||
        generation !== this.generation ||
        request !== this.historyRequest ||
        this.state.history !== null
      )
        return;
      const context = olderRows(capture.text, this.state.output);
      if (context) this.update({ context });
    } catch {
      // A user-initiated read can retry and report an actionable error.
    }
  }
  holdOutput() {
    const { history, busy, pending, output, context, selected } = this.state;
    if (!selected || busy || pending || history !== null || !output) return;
    ++this.historyRequest;
    this.update({
      history: context + output,
      historyLines: context ? 200 : 0,
      historyChanged: false,
      historyError: null,
      inputReady: false,
    });
  }
  async readHistory(lines: number, signal: AbortSignal) {
    const { connection, selected, busy, pending } = this.state;
    if (
      !connection ||
      !selected ||
      busy ||
      pending ||
      this.state.loadingHistory ||
      this.state.historyExhausted ||
      !sessionCapabilities(this.state).includes("terminal-history-v1") ||
      signal.aborted ||
      !Number.isInteger(lines) ||
      lines < 1 ||
      lines > 1000
    )
      return false;
    this.holdOutput();
    const visible = this.state.history;
    if (visible === null || lines <= this.state.historyLines) return false;
    const request = ++this.historyRequest;
    const generation = this.generation;
    const current = () =>
      request === this.historyRequest && generation === this.generation;
    this.update({ loadingHistory: true, historyError: null });
    try {
      const capture = await new HerdrClient(
        connection,
        this.ports.fetch,
      ).output(selected, signal, lines);
      if (!current() || signal.aborted) return false;
      const prefix = olderRows(capture.text, visible);
      if (prefix === null) {
        this.update({ historyError: "终端内容已变化，请回到最新后重试" });
        return false;
      }
      this.update({
        history: prefix + visible,
        historyLines: lines,
        historyExhausted: !prefix,
      });
      return true;
    } catch {
      if (current() && !signal.aborted)
        this.update({ historyError: "历史读取失败，点此重试" });
      return false;
    } finally {
      if (current()) this.update({ loadingHistory: false });
    }
  }
  returnToLive() {
    if (this.state.history === null) return;
    this.stopReads();
    ++this.generation;
    ++this.historyRequest;
    this.update({
      ...emptyScrollback,
      context: this.state.context,
      inputReady: false,
    });
  }
  async send(
    text: string,
    signal: AbortSignal,
    attachments: readonly string[] = [],
  ) {
    return this.perform({ kind: "prompt", text, attachments }, signal);
  }
  async input(text: string, signal: AbortSignal) {
    return this.perform({ kind: "input", text }, signal);
  }
  async keys(keys: readonly HerdrKey[], signal: AbortSignal) {
    return this.perform({ kind: "keys", keys }, signal);
  }
  async answer(dialogID: string, optionID: string, signal: AbortSignal) {
    if (
      this.state.dialog?.id !== dialogID ||
      !this.state.dialog.options.some((o) => o.id === optionID)
    )
      return false;
    return this.perform({ kind: "answer", dialogID, optionID }, signal);
  }
  async pressNumber(
    dialog: HerdrDialog,
    digit: TerminalDigit,
    signal: AbortSignal,
  ) {
    const { selected, output } = this.state;
    if (
      dialog !== this.state.dialog ||
      selected?.backend === "rex" ||
      !sessionCapabilities(this.state).includes("touch-dialog-v1")
    )
      return false;
    const choices = terminalChoices(selected?.agent, dialog, output);
    const row = choices?.numbers.find((o) => o.digit === digit);
    if (!choices || !row) return false;
    if (row === choices.numbers[0])
      return this.answer(dialog.id, choices.allow.id, signal);
    if (row === choices.numbers.at(-1))
      return this.answer(dialog.id, choices.deny.id, signal);
    // Existing Hubs bind some numbered rows to their exact printed label.
    // Only an explicit tap on that row may echo it. Never retry as raw keys.
    if (dialog.rules?.length) {
      const matches = dialog.rules.filter((r) => r.id === digit);
      if (
        matches.length !== 1 ||
        matches[0]?.label !== row.label ||
        dialog.options.some((o) => o.id === digit)
      )
        return false;
      return this.perform(
        {
          kind: "answer",
          dialogID: dialog.id,
          optionID: digit,
          confirmedRule: row.label,
        },
        signal,
      );
    }
    return this.perform({ kind: "keys", keys: [digit], dialog }, signal);
  }
  async menuAction(
    menuID: string,
    choice: HerdrMenuInput["choice"],
    signal: AbortSignal,
  ) {
    const menu = this.state.menu;
    if (
      !menu ||
      menu.id !== menuID ||
      ("apply" in choice
        ? !sessionCapabilities(this.state).includes("terminal-menu-apply-v1") ||
          !menu.actions.some((a) => a.id === choice.apply.action_id) ||
          (choice.apply.option_id !== undefined &&
            !menu.options.some((o) => o.id === choice.apply.option_id)) ||
          (choice.apply.checked_ids !== undefined &&
            choice.apply.checked_ids.some(
              (id) => !menu.options.some((o) => o.id === id),
            ))
        : "option_id" in choice
          ? !menu.canNavigate ||
            !menu.options.some((o) => o.id === choice.option_id)
          : !menu.actions.some((a) => a.id === choice.action_id))
    )
      return false;
    return this.perform({ kind: "menu", menuID, choice }, signal);
  }
  async uploadAttachment(
    file: {
      id: string;
      name: string;
      size: number;
      read(offset: number, length: number): Promise<string>;
    },
    signal: AbortSignal,
    onProgress: (received: number) => void,
  ): Promise<UploadReceipt> {
    const { connection, profileId, snapshot, selected } = this.state;
    if (
      !connection ||
      !snapshot ||
      !selected ||
      this.state.phase !== "ready" ||
      !sessionCapabilities(this.state).includes("terminal-attachments-v1")
    )
      throw new Error("当前连接暂不支持附件上传。");
    const current = () => {
      if (signal.aborted) throw new Error("上传已取消。");
      if (
        this.state.profileId !== profileId ||
        this.state.snapshot?.gateway_id !== snapshot.gateway_id ||
        this.state.selected?.terminal_id !== selected.terminal_id
      )
        throw new Error("会话或连接已变化，附件已保留。");
    };
    const client = new HerdrClient(connection, this.ports.fetch);
    const target = {
      gateway_id: snapshot.gateway_id,
      pane_id: selected.pane_id,
      terminal_id: selected.terminal_id,
      upload_id: file.id,
    };
    current();
    try {
      let { received } = await client.beginUpload(
        { ...target, name: file.name, size: file.size },
        signal,
      );
      if (!Number.isInteger(received) || received < 0 || received > file.size)
        throw new Error("上传进度不正确。");
      current();
      onProgress(received);
      while (received < file.size) {
        const end = Math.min(file.size, received + attachmentChunkBytes);
        const data = await file.read(received, end - received);
        current();
        const result = await client.uploadChunk(
          { ...target, offset: received, data },
          signal,
        );
        if (result.received !== end)
          throw new Error("附件进度与文件内容不一致。");
        received = end;
        current();
        onProgress(received);
      }
      const receipt = await client.finishUpload(target, signal);
      current();
      if (
        receipt.upload_id !== file.id ||
        receipt.gateway_id !== target.gateway_id ||
        receipt.terminal_id !== target.terminal_id ||
        receipt.pane_id !== target.pane_id ||
        receipt.size !== file.size ||
        receipt.name !== file.name
      )
        throw new Error("附件返回的会话或文件信息不一致。");
      return receipt;
    } catch (error) {
      // Abort only staging. It never sends text, keys, or deletes a delivered file.
      void client
        .abortUpload(target, new AbortController().signal)
        .catch(() => {});
      throw error;
    }
  }
  private async perform(
    action:
      | { kind: "prompt"; text: string; attachments: readonly string[] }
      | { kind: "input"; text: string }
      | { kind: "keys"; keys: readonly HerdrKey[]; dialog?: HerdrDialog }
      | {
          kind: "answer";
          dialogID: string;
          optionID: string;
          confirmedRule?: string;
        }
      | { kind: "menu"; menuID: string; choice: HerdrMenuInput["choice"] },
    signal: AbortSignal,
  ) {
    const { connection, profileId, snapshot, selected, pending, busy, phase } =
      this.state;
    if (
      !connection ||
      !profileId ||
      !snapshot ||
      !selected ||
      pending ||
      this.state.preview ||
      (snapshot.capabilities?.includes(screenStream) &&
        !this.state.inputReady) ||
      this.state.history !== null ||
      this.state.loadingHistory ||
      busy ||
      phase !== "ready" ||
      ("text" in action &&
        !action.text.trim() &&
        !(action.kind === "prompt" && action.attachments.length)) ||
      (action.kind !== "prompt" && !this.state.inputReady)
    )
      return false;
    if (
      action.kind === "prompt" &&
      action.attachments.length &&
      (!sessionCapabilities(this.state).includes("terminal-attachments-v1") ||
        this.state.menu ||
        this.state.dialog ||
        !["idle", "done"].includes(selected.agent_status))
    )
      return false;
    if (
      action.kind !== "prompt" &&
      !sessionCapabilities(this.state).includes(
        action.kind === "answer"
          ? "touch-dialog-v1"
          : action.kind === "menu"
            ? "terminal-menu-v1"
            : "terminal-input-v1",
      )
    ) {
      this.update({ error: "Hub 还不支持终端输入，请更新 Hub 后刷新。" });
      return false;
    }
    const generation = ++this.generation;
    this.stopReads();
    this.frames.delete(address(selected));
    this.cancelPreparation();
    this.update({ busy: true, inputReady: false, error: null });
    try {
      const client = new HerdrClient(connection, this.ports.fetch);
      // A terminal-only row has no Hub answer ID. Re-read that pane before
      // sending a digit, even when the desktop changed it between frames.
      if (action.kind === "keys" && action.dialog) {
        const live = await client.output(selected, signal);
        if (generation !== this.generation || signal.aborted) return false;
        if (
          !sameDialog(action.dialog, live.dialog ?? null) ||
          live.text !== this.state.output
        ) {
          this.publish(selected, live);
          return false;
        }
      }
      const requestID = this.ports.newID();
      await this.ports.data.write(pendingKey(profileId), requestID);
      if (generation !== this.generation || signal.aborted) return false;
      this.update({ pending: true });
      const target = {
        gateway_id: snapshot.gateway_id,
        request_id: requestID,
        pane_id: selected.pane_id,
        terminal_id: selected.terminal_id,
      };
      const receipt =
        action.kind === "menu"
          ? await client.menu(
              { ...target, menu_id: action.menuID, choice: action.choice },
              signal,
            )
          : action.kind === "answer"
            ? await client.answer(
                {
                  ...target,
                  dialog_id: action.dialogID,
                  option_id: action.optionID,
                  ...(action.confirmedRule !== undefined
                    ? { confirmed_rule: action.confirmedRule }
                    : {}),
                },
                signal,
              )
            : action.kind === "keys"
              ? await client.keys({ ...target, keys: action.keys }, signal)
              : action.kind === "input"
                ? await client.input({ ...target, text: action.text }, signal)
                : await client.prompt(
                    {
                      ...target,
                      text: action.text.trim(),
                      ...(action.attachments.length
                        ? { attachments: [...action.attachments] }
                        : {}),
                    },
                    signal,
                  );
      if (!receipt.submitted) throw new Error("发送结果尚未确认，请核对输出。");
      await this.ports.data.remove(pendingKey(profileId));
      if (generation !== this.generation) return false;
      this.update({ pending: false });
      return true;
    } catch (error) {
      if (
        generation === this.generation &&
        error instanceof HerdrRequestError &&
        error.notSubmitted
      ) {
        try {
          await this.ports.data.remove(pendingKey(profileId));
          this.update({ pending: false });
        } catch (storageError) {
          this.fail(storageError);
          return false;
        }
      }
      if (generation === this.generation) this.fail(error);
      return false;
    } finally {
      if (generation === this.generation) this.update({ busy: false });
    }
  }
  async acknowledge() {
    if (!this.state.profileId || this.state.busy) return;
    const generation = this.generation;
    this.update({ busy: true });
    try {
      await this.ports.data.remove(pendingKey(this.state.profileId));
      if (generation === this.generation)
        this.update({ pending: false, error: null });
    } catch (error) {
      if (generation === this.generation) this.fail(error);
    } finally {
      if (generation === this.generation) this.update({ busy: false });
    }
  }
}
