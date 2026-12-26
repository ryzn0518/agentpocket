import * as Schema from "effect/Schema";
import { normalizeHerdrOrigin } from "./client.ts";
import { HerdrConnection } from "./contracts.ts";

export const connectionKey = "herdr.connection.v1";

const Profile = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  origin: Schema.String,
  token: Schema.String,
});
export type Profile = typeof Profile.Type;
export type ProfileSummary = Omit<Profile, "token">;
export type ProfileInput = Omit<Profile, "id"> & { id?: string };
const Book = Schema.Struct({
  version: Schema.Literal(2),
  activeId: Schema.NullOr(Schema.String),
  profiles: Schema.Array(Profile),
});
export type ProfileBook = typeof Book.Type;

// Keep the legacy origin as the profile ID so its drafts, pins, colours and
// unconfirmed writes still resolve. Never rewrite the Keychain on startup.
export function readProfiles(raw: string | null): ProfileBook {
  if (raw === null) return { version: 2, activeId: null, profiles: [] };
  try {
    const saved = JSON.parse(raw);
    if (!("version" in saved)) {
      const { origin, token } =
        Schema.decodeUnknownSync(HerdrConnection)(saved);
      const id = normalizeHerdrOrigin(origin);
      if (!token.trim()) throw new Error();
      return {
        version: 2,
        activeId: id,
        profiles: [{ id, origin: id, token, name: "原有连接" }],
      };
    }
    const book = Schema.decodeUnknownSync(Book)(saved);
    const ids = new Set<string>();
    for (const profile of book.profiles) {
      if (
        !profile.id ||
        ids.has(profile.id) ||
        !profile.token.trim() ||
        normalizeHerdrOrigin(profile.origin) !== profile.origin
      )
        throw new Error();
      ids.add(profile.id);
    }
    if (book.activeId !== null && !ids.has(book.activeId)) throw new Error();
    return book;
  } catch {
    // Schema and JSON errors can include raw credentials.
    throw new Error("无法读取已保存的连接，原配置已保留。");
  }
}

export function profileSummary(book: ProfileBook) {
  return {
    profileId: book.activeId,
    profiles: book.profiles.map(({ id, name, origin }) => ({
      id,
      name,
      origin,
    })),
  };
}

// One Keychain update commits the list and its selection together. Retain
// the active credential at the top level for older app builds.
export function encodeProfiles(book: ProfileBook) {
  const active = book.profiles.find((p) => p.id === book.activeId);
  return JSON.stringify({
    ...book,
    origin: active?.origin,
    token: active?.token,
  });
}

export function upsertProfile(
  book: ProfileBook,
  input: ProfileInput,
  newID: () => string,
) {
  const existing = book.profiles.find((p) => p.id === input.id);
  if (input.id && !existing) throw new Error("配置已移除，请重新添加。");
  const origin = normalizeHerdrOrigin(input.origin);
  const token =
    input.token.trim() || (existing?.origin === origin ? existing.token : "");
  if (!token) throw new Error("请填写该服务器的访问令牌。");
  const name = input.name.trim() || origin;
  const id = existing?.id ?? "profile." + newID();
  if (
    book.profiles.some(
      (p) => p.id !== existing?.id && (p.name === name || p.id === id),
    )
  )
    throw new Error("请使用不同的配置名称。");
  const profile = { id, name, origin, token };
  const profiles = existing
    ? book.profiles.map((p) => (p.id === id ? profile : p))
    : [...book.profiles, profile];
  return {
    profiles,
    profile,
    credentialsChanged: existing?.origin !== origin || existing.token !== token,
  };
}
