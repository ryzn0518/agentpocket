import { expect, it } from "vitest";
import {
  imageAtPath,
  decodeImageBytes,
  validImageSize,
  maxImageBytes,
} from "./images.ts";
it("decodes exact binary image bytes without Node globals in the native implementation", () => {
  for (const size of [1, 2, 3, 4, 128, 4097]) {
    const bytes = Uint8Array.from({ length: size }, (_, i) => i % 256);
    expect(
      decodeImageBytes(Buffer.from(bytes).toString("base64"), size),
    ).toEqual(bytes);
  }
  for (const [data, size] of [
    ["YQ==", 2],
    ["AB==", 1],
    ["YWJ=", 2],
    ["YWJj!", 3],
    ["", 0],
    ["YWJj", maxImageBytes + 1],
  ] as const)
    expect(() => decodeImageBytes(data, size)).toThrow();
});
it("bounds image dimensions and pixel counts before native decoding", () => {
  expect(validImageSize(4032, 3024)).toBe(true);
  for (const [width, height] of [
    [0, 1],
    [1, -1],
    [20000, 2],
    [10000, 10000],
    [1.2, 4],
  ] as const)
    expect(validImageSize(width, height)).toBe(false);
});

it("opens the referenced image in the session working directory even when basenames collide", () => {
  const listing = {
    cwd: "/work/app",
    files: [
      { id: "nested", name: "out.png", path: "/work/app/other/out.png" },
      { id: "local", name: "out.png", path: "/work/app/out.png" },
      { id: "parent", name: "out.png", path: "/work/out.png" },
    ],
  };
  expect(imageAtPath(listing, "out.png")?.id).toBe("local");
  expect(imageAtPath(listing, "./sub/../out.png")?.id).toBe("local");
  expect(imageAtPath(listing, "../out.png")?.id).toBe("parent");
  expect(imageAtPath(listing, "/work/app/other/out.png")?.id).toBe("nested");
  expect(
    imageAtPath({ ...listing, files: listing.files.slice(0, 1) }, "out.png"),
  ).toBeUndefined();
  const file = {
    id: "win",
    name: "out.png",
    path: "C:\\work\\assets\\out.png",
  };
  expect(
    imageAtPath({ cwd: "C:\\work\\app", files: [file] }, "../assets/out.png"),
  ).toBe(file);
});
