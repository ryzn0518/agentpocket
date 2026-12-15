import { Directory, File, Paths } from "expo-file-system";
import * as Crypto from "expo-crypto";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { AttachmentDrafts } from "../herdr/attachmentDrafts.ts";
import { encodeAttachmentChunk, maxAttachmentBytes } from "../herdr/uploads.ts";
import { imageFileName } from "../herdr/images.ts";

const directory = () => new Directory(Paths.document, "attachment-drafts");
const owns = (uri: string) => {
  try {
    return new URL(uri).href.startsWith(directory().uri.replace(/\/?$/, "/"));
  } catch {
    return false;
  }
};
export function makeAttachmentDrafts() {
  const key = "ccdriver.attachments.v1";
  return new AttachmentDrafts({
    read: () => AsyncStorage.getItem(key),
    write: (value) => AsyncStorage.setItem(key, value),
    newID: () => Crypto.randomUUID(),
    files: {
      owns,
      prepare: async (source, id) => {
        const file = new File(source.uri);
        if (!file.exists) throw new Error("文件已不可用，请重新选择。");
        if (file.size > maxAttachmentBytes)
          throw new Error("单个附件不能超过 8 MB，请选择较小的文件。");
        const name = imageFileName(
          source.name
            .replace(/[\x00-\x1f\x7f/\\]/g, "_")
            .trim()
            .slice(0, 170) || "image",
          source.mime,
        );
        const suffix = /\.[a-z0-9]{1,10}$/i.exec(name)?.[0] ?? "";
        const folder = directory();
        folder.create({ intermediates: true, idempotent: true });
        const copy = new File(folder, id + suffix);
        try {
          await file.copy(copy);
        } catch (error) {
          if (copy.exists) copy.delete();
          throw error;
        }
        return {
          uri: copy.uri,
          name,
          mime: source.mime || copy.type || "application/octet-stream",
          size: copy.size,
        };
      },
      remove: (uri) => {
        if (owns(uri)) {
          const file = new File(uri);
          if (file.exists) file.delete();
        }
      },
      read: async (uri, offset, length) => {
        if (!owns(uri)) throw new Error("附件位置不正确，请重新选择。");
        const handle = new File(uri).open();
        try {
          handle.offset = offset;
          return encodeAttachmentChunk(await handle.readBytes(length));
        } finally {
          handle.close();
        }
      },
    },
  });
}

export async function previewAttachment(uri: string) {
  if (!owns(uri)) throw new Error("附件已不可用。");
  await new File(uri).preview();
}
