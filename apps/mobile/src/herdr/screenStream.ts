import * as S from "effect/Schema";
import { HerdrDialog, HerdrMenu, HerdrOutput } from "./contracts.ts";

export const screenStream = "screen-stream-v1";
export type Screen = typeof HerdrOutput.Type;
const target = {
  pane_id: S.String,
  terminal_id: S.String,
};
export const previewRequest = S.Struct({
  gateway_id: S.String,
  targets: S.Array(S.Struct(target)),
});
export type ScreenTarget = (typeof previewRequest.Type.targets)[number];
export const previewReply = S.Struct({
  gateway_id: S.String,
  frames: S.Array(S.Struct({ ...target, text: S.String })),
});
const patch = S.Struct({
  at: S.Int,
  remove: S.Int,
  insert: S.String,
});
const decode = S.decodeUnknownSync(
  S.Struct({
    ...target,
    gateway_id: S.String,
    seq: S.Int,
    text: S.optionalKey(S.String),
    patch: S.optionalKey(patch),
    dialog: S.optionalKey(HerdrDialog),
    menu: S.optionalKey(HerdrMenu),
  }),
);
export const maxFrameLength = 2 * 1024 * 1024;

// Terminal redraws can overwrite the middle of a line. Offsets use JS UTF-16
// units on both ends, including when a boundary falls inside a surrogate pair.
export function screenChange(previous: string | undefined, text: string) {
  if (previous === undefined) return { text };
  let at = 0;
  const limit = Math.min(text.length, previous.length);
  while (at < limit && text[at] === previous[at]) at++;
  let end = 0;
  while (
    end < limit - at &&
    text[text.length - end - 1] === previous[previous.length - end - 1]
  )
    end++;
  if (at + end < 64) return { text };
  return {
    patch: {
      at,
      remove: previous.length - at - end,
      insert: text.slice(at, text.length - end),
    },
  };
}

export function screenReceiver(
  gateway: string,
  agent: ScreenTarget,
  publish: (output: Screen) => void,
) {
  let last: string | undefined;
  let seq = 0;
  return (value: unknown) => {
    const frame = decode(value);
    if (
      frame.gateway_id !== gateway ||
      frame.pane_id !== agent.pane_id ||
      frame.terminal_id !== agent.terminal_id ||
      frame.seq !== seq + 1
    )
      throw new Error("窗口已变化，请重新同步。");
    let text = frame.text;
    if (frame.patch) {
      const { at, remove, insert } = frame.patch;
      if (
        text !== undefined ||
        last === undefined ||
        at < 0 ||
        remove < 0 ||
        at + remove > last.length
      )
        throw new Error("窗口更新不完整。");
      text = last.slice(0, at) + insert + last.slice(at + remove);
    }
    if (text === undefined || text.length > maxFrameLength)
      throw new Error("窗口内容不完整。");
    seq = frame.seq;
    last = text;
    publish({
      text,
      ...(frame.dialog ? { dialog: frame.dialog } : {}),
      ...(frame.menu ? { menu: frame.menu } : {}),
    });
  };
}

// Split at LF bytes before decoding. Native chunks may end mid-character.
export function frameLines(onFrame: (value: unknown) => void) {
  const decoder = new TextDecoder();
  let parts: Uint8Array[] = [];
  let size = 0;
  return (bytes: Uint8Array) => {
    let pos = 0;
    while (pos < bytes.length) {
      const next = bytes.indexOf(10, pos);
      const part = bytes.subarray(pos, next < 0 ? bytes.length : next);
      size += part.length;
      if (size > maxFrameLength) throw new Error("窗口更新过大。");
      parts.push(part);
      if (next < 0) break;
      if (size) {
        const data = new Uint8Array(size);
        let offset = 0;
        for (const piece of parts) {
          data.set(piece, offset);
          offset += piece.length;
        }
        onFrame(JSON.parse(decoder.decode(data)));
      }
      parts = [];
      size = 0;
      pos = next + 1;
    }
  };
}
