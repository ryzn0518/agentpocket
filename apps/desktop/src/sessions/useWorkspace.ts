import { invoke } from "@tauri-apps/api/core";
import { useEffect, useReducer, useRef, useState } from "react";
import { requestId, type Edit, type Target, type Operation } from "./model.ts";

type Result<T> =
  | { ok: true; data: T }
  | { ok: false; message: string; code: number; uncertain: boolean };
async function exchange<T>(profile: string, request: Operation) {
  return invoke<Result<T>>("workspace", { profile, request });
}
type Read<T> = {
  key: string;
  data?: T;
  error?: string;
  stale?: boolean;
  at?: number;
};

// One in-flight read per target. A previous target's response must never
// become the live screen or authorise a click, even if the address is reused.
export function useWorkspaceRead<T>(
  profile: string,
  request: Extract<Operation, { op: "list" | "screen" }>,
  delay: number,
  revision = 0,
) {
  const [last, set] = useState<Read<T>>();
  const [retry, again] = useReducer((n: number) => n + 1, 0);
  const body = JSON.stringify(request);
  const key = JSON.stringify([profile, body, revision]);
  useEffect(() => {
    if (!profile) return;
    let disposed = false;
    let pending = false;
    let timer = 0;
    let failures = 0;
    async function run() {
      if (disposed || pending || document.hidden) return;
      clearTimeout(timer);
      pending = true;
      try {
        const res = await exchange<T>(profile, JSON.parse(body));
        if (disposed) return;
        if (!res.ok) {
          failures++;
          set({ key, error: res.message, stale: res.code === 409 });
        } else {
          failures = 0;
          set({ key, data: res.data, at: Date.now() });
        }
      } catch (e) {
        if (!disposed) {
          failures++;
          set((old) => ({
            ...(old?.key === key ? old : {}),
            key,
            error: String(e),
          }));
        }
      } finally {
        pending = false;
        if (!disposed && !document.hidden && delay > 0)
          timer = window.setTimeout(
            run,
            failures ? Math.min(9000, 1200 * failures) : delay,
          );
      }
    }
    function visibility() {
      if (document.hidden) clearTimeout(timer);
      else void run();
    }
    void run();
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("focus", visibility);
    return () => {
      disposed = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("focus", visibility);
    };
  }, [key, body, profile, delay, retry]);
  return { ...(last?.key === key ? last : {}), again };
}

export type Slot = {
  draft: string;
  busy?: boolean;
  message?: string;
  failed?: boolean;
  uncertain?: boolean;
  answered?: string;
  revision: number;
};
const empty: Slot = { draft: "", revision: 0 };

// In-memory only. Drafts and in-flight writes belong to the exact terminal
// instance. An unconfirmed command is never retried on reconnect or focus.
export function useEdits() {
  const memory = useRef(new Map<string, Slot>());
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  function read(key: string) {
    return memory.current.get(key) ?? empty;
  }
  function patch(key: string, changes: Partial<Slot>) {
    const slot = { ...read(key), ...changes };
    memory.current.set(key, slot);
    redraw();
  }
  async function send(
    profile: string,
    key: string,
    target: Target,
    edit: Edit,
  ) {
    const state = read(key);
    if (state.busy || state.uncertain) return;
    const id =
      edit.op === "answer"
        ? edit.dialog_id
        : edit.op === "menu"
          ? edit.menu_id
          : undefined;
    if (id && id === state.answered) return;
    patch(key, { busy: true, message: undefined, failed: false });
    let result: Result<{ submitted: boolean }>;
    try {
      result = await exchange(profile, {
        ...edit,
        target,
        request_id: requestId(),
      });
    } catch {
      result = {
        ok: false,
        code: 0,
        message: "结果未确认，请先查看原终端，避免重复发送。",
        uncertain: true,
      };
    }
    const next = { busy: false, revision: read(key).revision + 1 };
    if (result.ok && result.data.submitted) {
      patch(key, {
        ...next,
        answered: id,
        message:
          edit.op === "reply"
            ? "已发送"
            : edit.op === "answer"
              ? edit.option_id === "0"
                ? "已允许一次"
                : "已拒绝"
              : "已提交选择",
        ...(edit.op === "reply" && read(key).draft === edit.text
          ? { draft: "" }
          : {}),
      });
    } else {
      patch(key, {
        ...next,
        failed: true,
        uncertain: result.ok || result.uncertain,
        message: result.ok ? "结果未确认，请核对终端" : result.message,
      });
    }
  }
  return { read, patch, send };
}
export type Edits = ReturnType<typeof useEdits>;
