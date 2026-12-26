import { expect, it } from "vitest";
import { AttachmentDrafts, attachmentIsReady } from "./attachmentDrafts.ts";
import {
  encodeAttachmentChunk,
  maxAttachmentBytes,
  type UploadReceipt,
} from "./uploads.ts";

function fixture() {
  let disk: string | null = null;
  let nextID = 0;
  const removed: string[] = [];
  const ports = {
    read: async () => disk,
    write: async (value: string) => {
      disk = value;
    },
    newID: () => `file-${++nextID}`,
    files: {
      prepare: async (
        source: { uri: string; name: string; mime: string },
        id: string,
      ) => ({ ...source, uri: `file:///drafts/${id}`, size: 3 }),
      owns: (uri: string) => uri.startsWith("file:///drafts/"),
      remove: (uri: string) => {
        removed.push(uri);
      },
      read: async () => "YWJj",
    },
  };
  return {
    ports,
    removed,
    store: new AttachmentDrafts(ports),
    disk: () => disk,
  };
}
const source = { uri: "file:///picker/a", name: "中文.png", mime: "image/png" };
const receipt = (id: string): UploadReceipt => ({
  upload_id: id,
  gateway_id: "gateway",
  pane_id: "remote/t1",
  terminal_id: "terminal",
  name: source.name,
  size: 3,
  path: "/remote/image.png",
});

it("preserves local attachment drafts by profile and terminal, without persisting remote receipts", async () => {
  const test = fixture();
  await test.store.load();
  await test.store.add("profile-a/terminal", [source]);
  await test.store.add("profile-b/terminal", [source]);
  const file = test.store.getSnapshot().drafts["profile-a/terminal"]![0]!;
  await test.store.upload(
    "profile-a/terminal",
    file.id,
    async (upload, _signal, progress) => {
      expect(await upload.read(0, 3)).toBe("YWJj");
      progress(3);
      return receipt(upload.id);
    },
  );
  const uploaded = test.store.getSnapshot().drafts["profile-a/terminal"]![0]!;
  expect(attachmentIsReady(uploaded, "gateway")).toBe(true);
  expect(attachmentIsReady(uploaded, "other-gateway")).toBe(false);
  await test.store.flush();
  expect(test.disk()).not.toContain("remote/image");
  const restored = new AttachmentDrafts(test.ports);
  await restored.load();
  expect(restored.getSnapshot().drafts["profile-a/terminal"]![0]!.status).toBe(
    "ready",
  );
  test.store.clearSent("profile-a/terminal", [file.id]);
  expect(test.store.getSnapshot().drafts["profile-a/terminal"]).toEqual([]);
  expect(test.store.getSnapshot().drafts["profile-b/terminal"]).toHaveLength(1);
  expect(test.removed).toHaveLength(1);
});

it("cancels upload without discarding its draft, and ignores late receipts after removal", async () => {
  const test = fixture();
  await test.store.load();
  await test.store.add("a", [source]);
  const id = test.store.getSnapshot().drafts.a![0]!.id;
  const done = Promise.withResolvers<UploadReceipt>();
  const task = test.store.upload("a", id, () => done.promise);
  test.store.cancelUploads("a");
  test.store.remove("a", id);
  done.resolve(receipt("upload"));
  await task;
  expect(test.store.getSnapshot().drafts.a).toEqual([]);
});

it("keeps failed files for manual retry, limits counts and releases oversized local copies", async () => {
  const test = fixture();
  await test.store.load();
  await test.store.add("a", [source, source, source, source, source]);
  expect(test.store.getSnapshot().drafts.a).toHaveLength(4);
  const id = test.store.getSnapshot().drafts.a![0]!.id;
  await test.store.upload("a", id, async () => {
    throw new Error("offline");
  });
  expect(test.store.getSnapshot().drafts.a![0]).toMatchObject({
    status: "error",
    error: "offline",
  });
  const oversized = new AttachmentDrafts({
    ...test.ports,
    files: {
      ...test.ports.files,
      prepare: async () => ({
        ...source,
        uri: "file:///drafts/too-big",
        size: maxAttachmentBytes + 1,
      }),
    },
  });
  await oversized.load();
  await oversized.add("b", [source]);
  expect(oversized.getSnapshot().drafts.b).toBeUndefined();
  expect(test.removed).toContain("file:///drafts/too-big");
});

it("encodes exact base64 at chunk boundaries without a Node Buffer on the phone", () => {
  for (const size of [0, 1, 2, 3, 17, 196608]) {
    const bytes = Uint8Array.from({ length: size }, (_, i) => i % 256);
    expect(encodeAttachmentChunk(bytes)).toBe(
      Buffer.from(bytes).toString("base64"),
    );
  }
});

it("keeps cancelled images paused instead of making them eligible for automatic restart", async () => {
  const test = fixture();
  await test.store.load();
  await test.store.add("a", [source]);
  const id = test.store.getSnapshot().drafts.a![0]!.id;
  const done = Promise.withResolvers<UploadReceipt>();
  const request = test.store.upload("a", id, () => done.promise);
  test.store.cancel("a", id);
  expect(test.store.getSnapshot().drafts.a![0]!.status).toBe("paused");
  done.resolve(receipt("old"));
  await request;
  expect(test.store.getSnapshot().drafts.a![0]!.status).toBe("paused");
  await test.store.upload("a", id, async (file) => receipt(file.id));
  expect(
    attachmentIsReady(test.store.getSnapshot().drafts.a![0]!, "gateway"),
  ).toBe(true);
});

it("can resume immediately while the cancelled request is still unwinding", async () => {
  const { store } = fixture();
  await store.load();
  await store.add("a", [source]);
  const current = () => store.getSnapshot().drafts.a![0]!;
  const id = current().id;
  const first = Promise.withResolvers<UploadReceipt>();
  const second = Promise.withResolvers<UploadReceipt>();
  const previous = store.upload("a", id, () => first.promise);
  store.cancel("a", id);
  const retry = store.upload("a", id, () => second.promise);
  first.reject(new Error("aborted"));
  await previous;
  expect(current().status).toBe("uploading");
  let duplicates = 0;
  await store.upload("a", id, async () => {
    duplicates++;
    return receipt("unexpected");
  });
  expect(duplicates).toBe(0);
  second.resolve(receipt("new"));
  await retry;
  expect(current()).toMatchObject({
    status: "uploaded",
    receipt: { upload_id: "new" },
  });
});
