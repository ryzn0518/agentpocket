import {
  maxAttachmentBytes,
  maxAttachments,
  validAttachmentName,
  type UploadReceipt,
} from "./uploads.ts";

export interface AttachmentSource {
  uri: string;
  name: string;
  mime: string;
}
export interface AttachmentDraft extends AttachmentSource {
  id: string;
  size: number;
  status: "ready" | "paused" | "uploading" | "uploaded" | "error";
  received: number;
  error?: string;
  receipt?: UploadReceipt;
  uploadedAt?: number;
}
interface State {
  ready: boolean;
  drafts: Readonly<Record<string, readonly AttachmentDraft[]>>;
  error: string | null;
}
export class AttachmentDrafts {
  private state: State = { ready: false, drafts: {}, error: null };
  private readonly listeners = new Set<() => void>();
  private readonly active = new Map<string, AbortController>();
  private writes = Promise.resolve();
  constructor(
    private readonly ports: {
      read(): Promise<string | null>;
      write(value: string): Promise<void>;
      newID(): string;
      files: {
        prepare(
          source: AttachmentSource,
          id: string,
        ): Promise<AttachmentSource & { size: number }>;
        owns(uri: string): boolean;
        remove(uri: string): void;
        read(uri: string, offset: number, length: number): Promise<string>;
      };
    },
  ) {}
  readonly getSnapshot = () => this.state;
  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private update(patch: Partial<State>, save = false) {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
    if (save) {
      // Persist local files, not ephemeral gateway receipts or upload progress.
      const value = JSON.stringify(
        Object.fromEntries(
          Object.entries(this.state.drafts).map(([key, files]) => [
            key,
            files.map(({ id, uri, name, mime, size }) => ({
              id,
              uri,
              name,
              mime,
              size,
            })),
          ]),
        ),
      );
      this.writes = this.writes
        .then(() => this.ports.write(value))
        .catch(() =>
          this.update({ error: "附件草稿保存失败，请暂时保留 App。" }),
        );
    }
  }
  async load() {
    try {
      const raw = await this.ports.read();
      const value: unknown = raw ? JSON.parse(raw) : {};
      if (!value || typeof value !== "object" || Array.isArray(value))
        throw new Error();
      const drafts: Record<string, AttachmentDraft[]> = {};
      for (const [key, list] of Object.entries(value)) {
        if (!Array.isArray(list)) continue;
        drafts[key] = list.slice(0, maxAttachments).flatMap((file) => {
          if (
            !file ||
            typeof file.id !== "string" ||
            !/^[\w-]{1,100}$/.test(file.id) ||
            typeof file.uri !== "string" ||
            !this.ports.files.owns(file.uri) ||
            typeof file.name !== "string" ||
            !validAttachmentName(file.name) ||
            typeof file.mime !== "string" ||
            !Number.isInteger(file.size) ||
            file.size < 0 ||
            file.size > maxAttachmentBytes
          )
            return [];
          return [
            {
              id: file.id,
              uri: file.uri,
              name: file.name,
              mime: file.mime,
              size: file.size,
              status: "ready" as const,
              received: 0,
            },
          ];
        });
      }
      this.update({ ready: true, drafts });
    } catch {
      this.update({ ready: true, error: "附件草稿读取失败。" });
    }
  }
  private patch(key: string, id: string, patch: Partial<AttachmentDraft>) {
    const list = this.state.drafts[key];
    if (!list?.some((file) => file.id === id)) return;
    this.update({
      drafts: {
        ...this.state.drafts,
        [key]: list.map((file) =>
          file.id === id ? { ...file, ...patch } : file,
        ),
      },
    });
  }
  async add(key: string, sources: readonly AttachmentSource[]) {
    if (!this.state.ready) return;
    this.update({ error: null });
    for (const source of sources) {
      if ((this.state.drafts[key]?.length ?? 0) >= maxAttachments) {
        this.update({ error: "每条消息最多添加 4 个附件。" });
        break;
      }
      const id = this.ports.newID();
      try {
        const file = await this.ports.files.prepare(source, id);
        if (
          !validAttachmentName(file.name) ||
          file.size < 0 ||
          file.size > maxAttachmentBytes
        ) {
          this.ports.files.remove(file.uri);
          throw new Error("单个附件不能超过 8 MB。");
        }
        const list = this.state.drafts[key] ?? [];
        if (list.length >= maxAttachments) {
          this.ports.files.remove(file.uri);
          throw new Error("每条消息最多添加 4 个附件。");
        }
        this.update(
          {
            drafts: {
              ...this.state.drafts,
              [key]: [...list, { ...file, id, status: "ready", received: 0 }],
            },
          },
          true,
        );
      } catch (error) {
        this.update({
          error: error instanceof Error ? error.message : "无法添加文件。",
        });
      }
    }
  }
  async upload(
    key: string,
    id: string,
    send: (
      file: {
        id: string;
        name: string;
        size: number;
        read(offset: number, length: number): Promise<string>;
      },
      signal: AbortSignal,
      progress: (received: number) => void,
    ) => Promise<UploadReceipt>,
  ) {
    const file = this.state.drafts[key]?.find((item) => item.id === id);
    const previous = this.active.get(id);
    if (!file || (previous && !previous.signal.aborted)) return;
    const request = new AbortController();
    this.active.set(id, request);
    this.patch(key, id, {
      status: "uploading",
      received: 0,
      error: undefined,
      receipt: undefined,
    });
    try {
      const receipt = await send(
        {
          id: this.ports.newID(),
          name: file.name,
          size: file.size,
          read: (offset, length) =>
            this.ports.files.read(file.uri, offset, length),
        },
        request.signal,
        (received) => {
          if (!request.signal.aborted) this.patch(key, id, { received });
        },
      );
      if (!request.signal.aborted)
        this.patch(key, id, {
          status: "uploaded",
          receipt,
          uploadedAt: Date.now(),
        });
    } catch (error) {
      // cancel() has already paused the draft. A retry may now own this id.
      if (request.signal.aborted) return;
      this.patch(key, id, {
        status: "error",
        error: error instanceof Error ? error.message : "上传失败，请重试。",
      });
    } finally {
      if (this.active.get(id) === request) this.active.delete(id);
    }
  }
  cancel(key: string, id: string) {
    this.active.get(id)?.abort();
    this.patch(key, id, { status: "paused", received: 0 });
  }
  cancelUploads(key: string) {
    for (const file of this.state.drafts[key] ?? [])
      if (file.status === "uploading") this.cancel(key, file.id);
  }
  remove(key: string, id: string) {
    const list = this.state.drafts[key] ?? [];
    const file = list.find((item) => item.id === id);
    this.active.get(id)?.abort();
    this.update(
      {
        drafts: {
          ...this.state.drafts,
          [key]: list.filter((item) => item.id !== id),
        },
      },
      true,
    );
    if (file)
      try {
        this.ports.files.remove(file.uri);
      } catch {
        /* An unused local copy can be cleaned up later. */
      }
  }
  clearSent(key: string, ids: readonly string[]) {
    for (const id of ids) this.remove(key, id);
  }
  async flush() {
    await this.writes;
  }
}

export function attachmentIsReady(
  file: AttachmentDraft,
  gatewayID: string | undefined,
) {
  return (
    file.status === "uploaded" &&
    file.receipt?.gateway_id === gatewayID &&
    Date.now() - (file.uploadedAt ?? 0) < 20 * 60_000
  );
}
