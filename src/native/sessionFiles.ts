import { decodeImageBytes } from "../herdr/images.ts";
import { Directory, File, Paths } from "expo-file-system";
import * as Crypto from "expo-crypto";
import * as Sharing from "expo-sharing";
import {
  maxTextFileBytes,
  utf8ByteLength,
  type TextFile,
} from "../herdr/files.ts";

export async function shareSessionFile(document: TextFile) {
  if (!(await Sharing.isAvailableAsync()))
    throw new Error("此设备无法打开文件保存或分享面板。");
  const bytes = utf8ByteLength(document.text);
  if (bytes !== document.bytes || bytes > maxTextFileBytes)
    throw new Error("文件不完整或过大，未保存。");
  const root = new Directory(Paths.cache, "session-file-exports");
  root.create({ intermediates: true, idempotent: true });
  const folder = new Directory(root, `${Date.now()}-${Crypto.randomUUID()}`);
  folder.create();
  const name = document.file.name
    .replace(/[\x00-\x1f\x7f/\\]/g, "_")
    .slice(0, 180);
  const file = new File(
    folder,
    name && ![".", ".."].includes(name) ? name : "session-file.txt",
  );
  try {
    await file.write(document.text);
    // Only private export copies are pruned. Files saved by the user through
    // the OS sheet are outside this directory and are never removed here.
    const old = root
      .list()
      .filter((entry): entry is Directory => entry instanceof Directory)
      .sort((a, b) => b.name.localeCompare(a.name))
      .slice(8);
    for (const entry of old) entry.delete();
    await Sharing.shareAsync(file.uri, { dialogTitle: "保存或分享会话文件" });
  } catch (error) {
    if (folder.exists) folder.delete();
    throw error;
  }
}

export async function shareSessionImage(
  image: import("../herdr/images.ts").SessionImage,
) {
  if (!(await Sharing.isAvailableAsync()))
    throw new Error("此设备无法打开保存或分享面板。");
  const data = decodeImageBytes(image.data, image.bytes);
  const root = new Directory(Paths.cache, "session-file-exports");
  root.create({ intermediates: true, idempotent: true });
  const folder = new Directory(root, `${Date.now()}-${Crypto.randomUUID()}`);
  folder.create();
  const extension = {
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "image/gif": ".gif",
    "image/webp": ".webp",
  }[image.mime];
  const name =
    image.file.name
      .replace(/[\x00-\x1f\x7f/\\]/g, "_")
      .replace(/\.[^.]+$/, "")
      .slice(0, 160) || "image";
  const file = new File(folder, name + extension);
  try {
    await file.write(data);
    for (const old of root
      .list()
      .filter((entry): entry is Directory => entry instanceof Directory)
      .sort((a, b) => b.name.localeCompare(a.name))
      .slice(8))
      old.delete();
    await Sharing.shareAsync(file.uri, {
      mimeType: image.mime,
      UTI: {
        "image/png": "public.png",
        "image/jpeg": "public.jpeg",
        "image/gif": "com.compuserve.gif",
        "image/webp": "org.webmproject.webp",
      }[image.mime],
      dialogTitle: "保存或分享图片",
    });
  } catch (error) {
    if (folder.exists) folder.delete();
    throw error;
  }
}
