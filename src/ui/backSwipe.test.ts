import { expect, it } from "vitest";
import { startBackSwipe } from "./backSwipe.ts";

const point = (pageX: number, pageY = 300, timestamp = 0) => ({
  pageX,
  pageY,
  timestamp,
});

it("starts only at the left edge and leaves taps alone", () => {
  expect(startBackSwipe(point(29), 390)).toBeNull();
  expect(startBackSwipe(point(180), 390)).toBeNull();
  const swipe = startBackSwipe(point(28), 390)!;
  expect(swipe.move(point(32))).toBe(0);
  expect(swipe.finish(point(32, 302, 20))).toBe(false);
});

it("accepts a deliberate drag or a short quick flick", () => {
  const drag = startBackSwipe(point(12), 400)!;
  expect(drag.move(point(62, 309))).toBe(0.5);
  expect(drag.finish(point(112, 315, 600))).toBe(true);
  expect(startBackSwipe(point(5), 390)!.finish(point(64, 300, 90))).toBe(true);
  expect(startBackSwipe(point(5), 390)!.finish(point(64, 300, 400))).toBe(
    false,
  );
});

it("ignores a drag that started vertically, diagonally or to the left", () => {
  for (const first of [point(16, 325), point(42, 324), point(2)]) {
    const swipe = startBackSwipe(point(16), 390)!;
    expect(swipe.move(first)).toBe(0);
    expect(swipe.finish(point(196, 310, 360))).toBe(false);
  }
});

it("lets the user pull back to cancel before releasing", () => {
  const swipe = startBackSwipe(point(8), 390)!;
  expect(swipe.move(point(176))).toBe(1);
  expect(swipe.finish(point(30, 308, 300))).toBe(false);
});
