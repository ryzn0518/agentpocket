import {
  isThemeMode,
  readSessionAppearance,
  type SessionAppearance,
  type ThemeMode,
} from "../appearance.ts";

interface Storage {
  read(key: string): Promise<string | null>;
  write(key: string, value: string): Promise<void>;
}

interface PreferencesState {
  ready: boolean;
  drafts: Readonly<Record<string, string>>;
  pinned: readonly string[];
  error: string | null;
  theme: ThemeMode;
  appearances: Readonly<Record<string, SessionAppearance>>;
}

const key = "ccdriver.workspace.v1";
export const terminalPreferenceKey = (origin: string, terminalID: string) =>
  JSON.stringify([origin, terminalID]);

export class WorkspacePreferences {
  private state: PreferencesState = {
    ready: false,
    drafts: {},
    pinned: [],
    error: null,
    theme: "dark",
    appearances: {},
  };
  private listeners = new Set<() => void>();
  private pending: string | null = null;
  private saving: Promise<void> | null = null;
  constructor(private readonly storage: Storage) {}
  readonly getSnapshot = () => this.state;
  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private update(patch: Partial<PreferencesState>) {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }
  async load() {
    try {
      const raw = await this.storage.read(key);
      if (!raw) {
        this.update({ ready: true });
        return;
      }
      const value: unknown = JSON.parse(raw);
      if (
        !value ||
        typeof value !== "object" ||
        !("drafts" in value) ||
        !("pinned" in value) ||
        !value.drafts ||
        typeof value.drafts !== "object" ||
        Array.isArray(value.drafts) ||
        !Object.values(value.drafts).every(
          (draft) => typeof draft === "string",
        ) ||
        !Array.isArray(value.pinned) ||
        !value.pinned.every((pin) => typeof pin === "string")
      )
        throw new Error("Invalid preferences");
      this.update({
        ready: true,
        drafts: value.drafts as Record<string, string>,
        pinned: value.pinned,
        theme:
          "theme" in value && isThemeMode(value.theme) ? value.theme : "dark",
        appearances:
          "appearances" in value &&
          value.appearances &&
          typeof value.appearances === "object" &&
          !Array.isArray(value.appearances)
            ? Object.fromEntries(
                Object.entries(value.appearances).flatMap(([key, item]) => {
                  const appearance = readSessionAppearance(item);
                  return appearance ? [[key, appearance]] : [];
                }),
              )
            : {},
      });
    } catch {
      this.update({ ready: true, error: "无法读取本机设置。" });
    }
  }
  setDraft(terminal: string, text: string) {
    if (!this.state.ready) return;
    const drafts = { ...this.state.drafts };
    if (text) drafts[terminal] = text;
    else delete drafts[terminal];
    this.update({ drafts });
    this.persist();
  }
  togglePin(terminal: string) {
    if (!this.state.ready) return;
    const pinned = this.state.pinned.includes(terminal)
      ? this.state.pinned.filter((pin) => pin !== terminal)
      : [...this.state.pinned, terminal];
    this.update({ pinned });
    this.persist();
  }
  setTheme(theme: ThemeMode) {
    if (!this.state.ready) return;
    this.update({ theme });
    this.persist();
  }
  setAppearance(terminal: string, appearance: SessionAppearance) {
    if (!this.state.ready) return;
    const appearances = { ...this.state.appearances };
    if (
      appearance.preset === "default" &&
      !appearance.background &&
      !appearance.foreground
    )
      delete appearances[terminal];
    else appearances[terminal] = appearance;
    this.update({ appearances });
    this.persist();
  }
  private persist() {
    this.pending = JSON.stringify({
      drafts: this.state.drafts,
      pinned: this.state.pinned,
      theme: this.state.theme,
      appearances: this.state.appearances,
    });
    if (this.saving) return;
    this.saving = this.drain().finally(() => {
      this.saving = null;
      if (this.pending !== null) this.persist();
    });
  }
  private async drain() {
    while (this.pending !== null) {
      const value = this.pending;
      this.pending = null;
      try {
        await this.storage.write(key, value);
        this.update({ error: null });
      } catch {
        this.pending = null;
        this.update({
          error: "本机设置保存失败，请在关闭 App 前复制重要输入。",
        });
        return;
      }
    }
  }
  async flush() {
    while (this.saving) await this.saving;
  }
}
