import { sessionCapabilities } from "./presentation.ts";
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
  ...emptyScrollback,
  dialog: null,
  menu: null,
  inputReady: false,
  pending: false,
  busy: false,
  phase: "loading",
  error: null,
};

export class HerdrController {
  private state = initialState;
  private readonly listeners = new Set<() => void>();
  private generation = 0;
  // A write or session switch invalidates the previous poll. Its network
  // response must neither delay a fresh screen nor release a newer poll.
  private syncing: { generation: number; signal: AbortSignal } | null = null;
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
    ++this.generation;
    this.update({
      selected: agent,
      output: "",
      ...emptyScrollback,
      dialog: null,
      menu: null,
      inputReady: false,
      error: null,
    });
  }
  async sync(signal: AbortSignal) {
    const { connection } = this.state;
    const generation = this.generation;
    if (
      !connection ||
      this.state.busy ||
      signal.aborted ||
      (this.syncing?.generation === generation && !this.syncing.signal.aborted)
    )
      return;
    ++this.syncNumber;
    const request = { generation, signal };
    this.syncing = request;
    const current = () => generation === this.generation && !signal.aborted;
    try {
      const client = new HerdrClient(connection, this.ports.fetch);
      const { selected: previous, snapshot: last } = this.state;
      // Both reads validate the full terminal address. Start them together, but
      // never publish a speculative screen for a removed pane or a new gateway.
      const facts = client.agents(signal);
      const screen = previous
        ? client.output(previous, signal).then(
            (output) => ({ output }),
            (error: unknown) => ({ error }),
          )
        : null;
      const fresh = await facts;
      if (!current()) return;
      const snapshot = last && sameSnapshot(last, fresh) ? last : fresh;
      const selected = previous
        ? (snapshot.agents.find(
            (agent) =>
              agent.pane_id === previous.pane_id &&
              agent.terminal_id === previous.terminal_id,
          ) ?? null)
        : null;
      const reset =
        (previous && !selected) || snapshot.gateway_id !== last?.gateway_id;
      if (reset) ++this.historyRequest;
      this.update({
        snapshot,
        selected,
        error: null,
        phase: "ready",
        ...(reset
          ? {
              ...emptyScrollback,
              output: "",
              dialog: null,
              menu: null,
              inputReady: false,
            }
          : {}),
      });
      if (!selected || !screen || !current()) return;
      const result = reset
        ? { output: await client.output(selected, signal) }
        : await screen;
      if ("error" in result) throw result.error;
      const { output } = result;
      if (!current()) return;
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
      this.update({
        output: output.text,
        context: sameTop ? context : "",
        dialog: sameDialog(dialog, nextDialog) ? dialog : nextDialog,
        menu: sameMenu(menu, nextMenu) ? menu : nextMenu,
        inputReady: history === null,
        historyChanged: history !== null && (historyChanged || changed),
      });
    } catch (error) {
      if (current()) {
        this.update({ phase: "offline", inputReady: false });
        this.fail(error);
      }
    } finally {
      if (this.syncing === request) {
        this.syncing = null;
        const queued = this.queuedSync;
        this.queuedSync = null;
        if (queued && !queued.aborted) await this.sync(queued);
      }
    }
  }
  async syncAfterChange(signal: AbortSignal, debounceMs = 0) {
    // A poll started after the event covers it. An older in-flight read
    // still needs a follow-up, even if it finished during the delay.
    const before = this.syncNumber;
    if (debounceMs) await delay(debounceMs, signal);
    if (signal.aborted || before !== this.syncNumber) return;
    if (
      this.syncing?.generation === this.generation &&
      !this.syncing.signal.aborted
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
      | { kind: "keys"; keys: readonly HerdrKey[] }
      | { kind: "answer"; dialogID: string; optionID: string }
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
      this.update({ error: "电脑端网关还不支持终端输入，请更新网关后刷新。" });
      return false;
    }
    const generation = ++this.generation;
    this.update({ busy: true, inputReady: false, error: null });
    try {
      const requestID = this.ports.newID();
      await this.ports.data.write(pendingKey(profileId), requestID);
      if (generation !== this.generation || signal.aborted) return false;
      this.update({ pending: true });
      const client = new HerdrClient(connection, this.ports.fetch);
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
