import * as Schema from "effect/Schema";
import { plainScreen, type Screen } from "./screen.ts";
import { UploadTarget } from "./uploads.ts";

export const maxTextFileBytes = 8 * 1024 * 1024;
export const SessionFile = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  path: Schema.String,
});
export type SessionFile = typeof SessionFile.Type;
export const SessionFiles = Schema.Struct({
  gateway_id: Schema.String,
  pane_id: Schema.String,
  terminal_id: Schema.String,
  cwd: Schema.String,
  files: Schema.Array(SessionFile),
});
export type SessionFiles = typeof SessionFiles.Type;
export const FileRequest = Schema.Struct({
  ...UploadTarget,
  file_id: Schema.String,
});
export type FileRequest = typeof FileRequest.Type;
export const TextFile = Schema.Struct({
  ...UploadTarget,
  file: SessionFile,
  text: Schema.String,
  bytes: Schema.Number,
  lines: Schema.Number,
});
export type TextFile = typeof TextFile.Type;

// Count bytes without allocating a second file-sized buffer or depending on an
// engine global. Lone surrogates encode as the standard replacement character.
export function utf8ByteLength(text: string) {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes++;
    else if (code < 0x800) bytes += 2;
    else if (
      code >= 0xd800 &&
      code <= 0xdbff &&
      text.charCodeAt(i + 1) >= 0xdc00 &&
      text.charCodeAt(i + 1) <= 0xdfff
    ) {
      bytes += 4;
      i++;
    } else bytes += 3;
  }
  return bytes;
}

// References are candidates mentioned in output, not proof that a file exists
// or was produced by the agent. No directory enumeration or URL fetching.
export function fileReferences(output: Screen) {
  const text = plainScreen(output);
  const paths = new Set<string>();
  const add = (value: string) => {
    const path = value
      .replace(/(?::\d+(?::\d+)?|#L\d+(?:-L\d+)?)$/, "")
      .replace(/^\.\//, "");
    if (
      path.length > 4096 ||
      !path ||
      /[\x00-\x1f\x7f]/.test(path) ||
      /^(?:[a-z]+:\/\/|~\/)/i.test(path) ||
      /[<>|*?]/.test(path)
    )
      return;
    // A known filename extension avoids turning arbitrary prose into a path.
    if (!/\.[\w-]{1,12}$/u.test(path)) return;
    if (paths.size < 64) paths.add(path);
  };
  for (const match of text.matchAll(/`([^`\n]+)`|\[[^\]\n]+\]\(([^)\n]+)\)/g)) {
    const value = match[1] ?? match[2]!;
    if (!/\s/.test(value) || /^(?:\/|[a-z]:[\\/])/i.test(value)) add(value);
  }
  const plain = text.replace(/`([^`\n]+)`|\[[^\]\n]+\]\(([^)\n]+)\)/g, "");
  for (const line of plain.split("\n")) {
    const diff = /^(?:--- a\/|\+\+\+ b\/)(\S+)/.exec(line);
    if (diff) {
      add(diff[1]!);
      continue;
    }
    for (const match of line.matchAll(
      /(?:^|[\s("'=：])((?:[a-z]:[\\/]|\.{0,2}\/)?[\p{L}\p{N}_@./\\-]+\.[\w-]{1,12}(?::\d+(?::\d+)?|#L\d+(?:-L\d+)?)?)(?=$|[\s),;:，。'"`])/giu,
    ))
      add(match[1]!);
  }
  return [...paths];
}
