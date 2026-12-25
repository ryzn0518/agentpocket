import { darkColors, lightColors } from "./ui/theme.ts";

export type ThemeMode = "system" | "light" | "dark";
export type ColorScheme = "light" | "dark";
export const sessionColors = [
  { id: "default", label: "默认", dark: "#0f1114", light: "#ffffff" },
  { id: "slate", label: "石墨", dark: "#1b2026", light: "#e8ebef" },
  { id: "blue", label: "海蓝", dark: "#102136", light: "#e7effb" },
  { id: "green", label: "森林", dark: "#14291e", light: "#e7f2e8" },
  { id: "plum", label: "葡萄", dark: "#281b30", light: "#f1e9f7" },
  { id: "amber", label: "暖沙", dark: "#2d2417", light: "#faf0db" },
] as const;
export type SessionColor = (typeof sessionColors)[number]["id"];
export interface SessionAppearance {
  preset: SessionColor;
  background?: string;
  foreground?: string;
}
export function isThemeMode(value: unknown): value is ThemeMode {
  return value === "system" || value === "light" || value === "dark";
}
export function normalizeHex(value: string) {
  const candidate = value.trim();
  return /^#?[0-9a-f]{6}$/i.test(candidate)
    ? "#" + candidate.replace(/^#/, "").toLowerCase()
    : null;
}
export function readSessionAppearance(
  value: unknown,
): SessionAppearance | undefined {
  if (
    !value ||
    typeof value !== "object" ||
    !("preset" in value) ||
    !sessionColors.some((color) => color.id === value.preset)
  )
    return;
  return {
    preset: value.preset as SessionColor,
    ...("background" in value &&
    typeof value.background === "string" &&
    normalizeHex(value.background)
      ? { background: normalizeHex(value.background)! }
      : {}),
    ...("foreground" in value &&
    typeof value.foreground === "string" &&
    normalizeHex(value.foreground)
      ? { foreground: normalizeHex(value.foreground)! }
      : {}),
  };
}

function rgb(value: string): readonly number[] | null {
  if (/^#[0-9a-f]{6}$/i.test(value))
    return [1, 3, 5].map((index) =>
      Number.parseInt(value.slice(index, index + 2), 16),
    );
  const match = /^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/.exec(value);
  return match
    ? match.slice(1).map((n) => Math.max(0, Math.min(255, Number(n))))
    : null;
}
function luminance(color: readonly number[]) {
  const values = color
    .map((channel) => channel / 255)
    .map((channel) =>
      channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
    );
  return values[0]! * 0.2126 + values[1]! * 0.7152 + values[2]! * 0.0722;
}
export function contrastRatio(a: string, b: string) {
  const left = rgb(a),
    right = rgb(b);
  if (!left || !right) return 0;
  const x = luminance(left),
    y = luminance(right);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
export function readableColor(foreground: string, background: string) {
  const source = rgb(foreground),
    ground = rgb(background);
  if (!ground) return foreground;
  const target =
    contrastRatio("#ffffff", background) >= contrastRatio("#000000", background)
      ? 255
      : 0;
  if (!source) return target ? "#ffffff" : "#000000";
  if (contrastRatio(foreground, background) >= 4.5) return foreground;
  for (let step = 1; step <= 20; step++) {
    const color =
      "#" +
      source
        .map((channel) =>
          Math.round(channel + ((target - channel) * step) / 20)
            .toString(16)
            .padStart(2, "0"),
        )
        .join("");
    if (contrastRatio(color, background) >= 4.5) return color;
  }
  return target ? "#ffffff" : "#000000";
}

// Catppuccin Mocha and Latte slots in Ghostty's ANSI order.
const darkAnsi = [
  "#45475a",
  "#f38ba8",
  "#a6e3a1",
  "#f9e2af",
  "#89b4fa",
  "#f5c2e7",
  "#94e2d5",
  "#bac2de",
  "#585b70",
  "#f7aec2",
  "#c2ecbf",
  "#fcd682",
  "#aeccfc",
  "#f398da",
  "#b1eae1",
  "#a6adc8",
];
const lightAnsi = [
  "#bcc0cc",
  "#d20f39",
  "#40a02b",
  "#df8e1d",
  "#1e66f5",
  "#ea76cb",
  "#179299",
  "#5c5f77",
  "#acb0be",
  "#e7103f",
  "#46b02f",
  "#e49931",
  "#3878f6",
  "#ef95d7",
  "#19a1a8",
  "#6c6f85",
];

export type TerminalBand = "prompt" | "added" | "removed";

// Tint the session's actual background so custom themes keep their character.
function tint(background: string, accent: string, amount: number) {
  const base = rgb(background)!;
  return (
    "#" +
    rgb(accent)!
      .map((c, i) =>
        Math.round(base[i]! * (1 - amount) + c * amount)
          .toString(16)
          .padStart(2, "0"),
      )
      .join("")
  );
}
export function terminalPalette(
  scheme: ColorScheme,
  appearance?: SessionAppearance,
) {
  const app = scheme === "light" ? lightColors : darkColors;
  const preset =
    sessionColors.find((color) => color.id === appearance?.preset) ??
    sessionColors[0];
  const background = appearance?.background ?? preset[scheme];
  const light =
    contrastRatio("#000000", background) > contrastRatio("#ffffff", background);
  const foreground = readableColor(
    appearance?.foreground ?? (light ? "#303731" : "#e0e3df"),
    background,
  );
  const ansi = light ? lightAnsi : darkAnsi;
  return {
    background,
    foreground,
    bands: {
      prompt: tint(
        background,
        light ? lightColors.accent : darkColors.accent,
        light ? 0.1 : 0.14,
      ),
      added: tint(background, ansi[2]!, light ? 0.11 : 0.1),
      removed: tint(background, ansi[1]!, light ? 0.1 : 0.11),
    },
    promptEdge: ansi[4]!,
    grid: tint(background, foreground, 0.26),
    heading: tint(background, foreground, 0.08),

    accent: readableColor(app.accent, background),
    muted: readableColor(light ? "#6c6f85" : "#9399b2", background),
    ansi,
  };
}
export type TerminalPalette = ReturnType<typeof terminalPalette>;
export function terminalPaint(
  segment: {
    fg?: string;
    bg?: string;
    inverse?: boolean;
    dim?: boolean;
    muted?: boolean;
  },
  palette: TerminalPalette,
  band?: TerminalBand,
) {
  const resolve = (value?: string) => {
    if (!value) return undefined;
    const slot = /^var\(--ansi-(\d+)\)$/.exec(value);
    return slot ? palette.ansi[Number(slot[1])] : value;
  };
  const background =
    segment.inverse && segment.bg === "#fafafa"
      ? palette.foreground
      : resolve(segment.bg);
  const foreground =
    segment.inverse && segment.fg === "#0a0a0a"
      ? palette.background
      : resolve(segment.fg);
  return {
    foreground: readableColor(
      foreground ??
        (segment.dim || segment.muted ? palette.muted : palette.foreground),
      background ?? (band ? palette.bands[band] : palette.background),
    ),
    background,
  };
}
