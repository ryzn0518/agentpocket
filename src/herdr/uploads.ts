import * as Schema from "effect/Schema";

export const maxAttachmentBytes = 8 * 1024 * 1024;
export const attachmentChunkBytes = 192 * 1024;
export const maxAttachments = 4;
export const UploadTarget = {
  gateway_id: Schema.String,
  pane_id: Schema.String,
  terminal_id: Schema.String,
};
export const UploadBegin = Schema.Struct({
  ...UploadTarget,
  upload_id: Schema.String,
  name: Schema.String,
  size: Schema.Number,
});
export type UploadBegin = typeof UploadBegin.Type;
export const UploadReference = Schema.Struct({
  ...UploadTarget,
  upload_id: Schema.String,
});
export type UploadReference = typeof UploadReference.Type;
export const UploadChunk = Schema.Struct({
  ...UploadReference.fields,
  offset: Schema.Number,
  data: Schema.String,
});
export type UploadChunk = typeof UploadChunk.Type;
export const UploadProgress = Schema.Struct({ received: Schema.Number });
export const UploadReceipt = Schema.Struct({
  ...UploadReference.fields,
  name: Schema.String,
  size: Schema.Number,
  path: Schema.String,
});
export type UploadReceipt = typeof UploadReceipt.Type;

export function validAttachmentName(name: string) {
  return (
    name.length > 0 &&
    name.length <= 180 &&
    !/[\x00-\x1f\x7f/\\]/.test(name) &&
    ![".", ".."].includes(name)
  );
}

const alphabet =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
export function encodeAttachmentChunk(bytes: Uint8Array) {
  let result = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!,
      b = bytes[i + 1],
      c = bytes[i + 2];
    result +=
      alphabet[a >> 2]! +
      alphabet[((a & 3) << 4) | ((b ?? 0) >> 4)]! +
      (b === undefined ? "=" : alphabet[((b & 15) << 2) | ((c ?? 0) >> 6)]!) +
      (c === undefined ? "=" : alphabet[c & 63]!);
  }
  return result;
}

export function attachmentMessage(
  text: string,
  files: readonly UploadReceipt[],
) {
  if (!files.length) return text;
  return [
    text.trim(),
    "附件已上传到本会话所在机器，请按需读取以下文件：",
    ...files.map(
      (file) => `- ${JSON.stringify(file.name)}: ${JSON.stringify(file.path)}`,
    ),
  ]
    .filter(Boolean)
    .join("\n");
}
