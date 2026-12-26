import * as Schema from "effect/Schema";
import { SessionFile, type SessionFiles } from "./files.ts";
import { UploadTarget } from "./uploads.ts";

export const maxImageBytes = 8 * 1024 * 1024;
export const SessionImage = Schema.Struct({
  ...UploadTarget,
  file: SessionFile,
  data: Schema.String,
  mime: Schema.Literals(["image/png", "image/jpeg", "image/gif", "image/webp"]),
  bytes: Schema.Number,
  width: Schema.Number,
  height: Schema.Number,
});
export type SessionImage = typeof SessionImage.Type;
export function imageFileName(name: string, mime: string) {
  const extension = (
    {
      "image/png": ".png",
      "image/jpeg": ".jpg",
      "image/gif": ".gif",
      "image/webp": ".webp",
    } as Record<string, string>
  )[mime];
  return extension && !name.toLowerCase().endsWith(extension)
    ? name.replace(/\.[^.]+$/, "") + extension
    : name;
}
export const isImagePath = (path: string) =>
  /\.(?:png|jpe?g|gif|webp)$/i.test(path);
// Match the gateway's resolved path, including ../ references. Never open a
// different file just because it has the same basename.
export function imageAtPath(
  listing: Pick<SessionFiles, "cwd" | "files">,
  reference: string,
) {
  const windows = /^[a-z]:[\\/]/i.test(listing.cwd);
  const clean = (path: string) => (windows ? path.replaceAll("\\", "/") : path);
  const cwd = clean(listing.cwd);
  const path = clean(reference);
  const absolute =
    windows && /^[a-z]:\//i.test(path)
      ? path
      : path.startsWith("/")
        ? (windows ? cwd.slice(0, 2) : "") + path
        : cwd + "/" + path;
  const parts: string[] = [];
  const root = windows ? absolute.slice(0, 2) : "";
  for (const part of absolute.slice(root.length).split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  const resolved = root + "/" + parts.join("/");
  return listing.files.find((file) => clean(file.path) === resolved);
}

export function validImageSize(width: number, height: number) {
  return (
    Number.isInteger(width) &&
    Number.isInteger(height) &&
    width > 0 &&
    height > 0 &&
    Math.max(width, height) <= 16384 &&
    width * height <= 40_000_000
  );
}
export function imageDataUri(image: SessionImage) {
  return `data:${image.mime};base64,${image.data}`;
}
export function decodeImageBytes(data: string, bytes: number) {
  const padding = data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0;
  if (
    !Number.isInteger(bytes) ||
    bytes <= 0 ||
    bytes > maxImageBytes ||
    data.length % 4 ||
    (data.length / 4) * 3 - padding !== bytes ||
    !/^[A-Za-z0-9+/]*={0,2}$/.test(data)
  )
    throw new Error("图片数据不完整。");
  const alphabet =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const lookup = new Uint8Array(128);
  for (let i = 0; i < alphabet.length; i++) lookup[alphabet.charCodeAt(i)] = i;
  if (
    (padding === 2 && lookup[data.charCodeAt(data.length - 3)]! & 15) ||
    (padding === 1 && lookup[data.charCodeAt(data.length - 2)]! & 3)
  )
    throw new Error("图片数据不完整。");
  const result = new Uint8Array(bytes);
  let offset = 0;
  for (let i = 0; i < data.length; i += 4) {
    const value =
      (lookup[data.charCodeAt(i)]! << 18) |
      (lookup[data.charCodeAt(i + 1)]! << 12) |
      (lookup[data.charCodeAt(i + 2)]! << 6) |
      lookup[data.charCodeAt(i + 3)]!;
    if (offset < bytes) result[offset++] = value >> 16;
    if (offset < bytes) result[offset++] = value >> 8;
    if (offset < bytes) result[offset++] = value;
  }
  return result;
}
