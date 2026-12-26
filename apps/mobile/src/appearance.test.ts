import { expect, it } from "vitest";
import {
  contrastRatio,
  sessionColors,
  terminalPalette,
  terminalPaint,
} from "./appearance.ts";
import { parseAnsi } from "./vendor/collie/ansi.ts";

it("keeps text and ANSI highlights readable on every preset in both modes and arbitrary backgrounds", () => {
  const segments = parseAnsi(
    "\x1b[97mwhite\x1b[30mblack\x1b[38;2;255;255;255mtruecolor\x1b[0;7minverse\x1b[0mnormal",
  );
  for (const scheme of ["light", "dark"] as const) {
    for (const appearance of [
      ...sessionColors.map((preset) => ({ preset: preset.id })),
      ...["#ffffff", "#000000", "#777777", "#ffdd00"].map((background) => ({
        preset: "default" as const,
        background,
        foreground: background,
      })),
    ]) {
      const palette = terminalPalette(scheme, appearance);
      expect(
        contrastRatio(palette.foreground, palette.background),
      ).toBeGreaterThanOrEqual(4.5);
      for (const segment of segments) {
        const paint = terminalPaint(segment, palette);
        expect(
          contrastRatio(
            paint.foreground,
            paint.background ?? palette.background,
          ),
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  }
});

it("preserves readable explicit colors and follows default inverse video on a custom background", () => {
  const palette = terminalPalette("dark", {
    preset: "blue",
    background: "#182333",
    foreground: "#eeeeee",
  });
  expect(palette.foreground).toBe("#eeeeee");
  const inverse = parseAnsi("\x1b[7mselected")[0]!;
  expect(terminalPaint(inverse, palette)).toEqual({
    foreground: palette.background,
    background: palette.foreground,
  });
});

it("keeps highlighted rows readable on light, dark and custom backgrounds", () => {
  for (const scheme of ["dark", "light"] as const) {
    for (const background of [undefined, "#ffeecc", "#121020", "#808080"]) {
      const palette = terminalPalette(scheme, {
        preset: "default",
        background,
      });
      for (const band of ["prompt", "added", "removed"] as const) {
        expect(palette.bands[band]).not.toBe(palette.background);
        for (const fg of [
          undefined,
          "var(--ansi-1)",
          "var(--ansi-2)",
          "var(--ansi-6)",
        ]) {
          const { foreground } = terminalPaint({ fg }, palette, band);
          expect(
            contrastRatio(foreground, palette.bands[band]),
          ).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  }
});
