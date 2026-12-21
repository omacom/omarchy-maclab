// The sign-in store: Better Auth's tables in the web's own SQLite file, on
// Node's own node:sqlite, which Better Auth's migrations run on, so that the
// Lab release carries no compiled add-on.
//
// Better Auth keeps a session's token as it is in the cookie. Here the store
// keeps only its SHA-256: every call of Better Auth's that writes a session
// or looks one up by its token goes through hashedTokens, which hashes the
// token on its way in and gives Better Auth back the token it asked with. So
// a token read from the store, or from a copy of it, is the hash of one, and
// sent as the cookie, even signed with the web's secret, it names no session.
//
// What the store keeps of a person is their GitHub account id and handle: no
// e-mail address (Better Auth needs one, so it holds a placeholder made from
// the id), no GitHub token, no browser name and no address.

import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { BetterAuthPlugin, DBAdapter, DBTransactionAdapter, Where } from "better-auth";
import type { Cut, SessionStore } from "@/lib/labd/sessions";

// Opens the store at path, made empty where there is none. Its folder is the
// web's own; the file is the web's user's alone.
export function openStore(path: string): DatabaseSync {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path, { enableForeignKeyConstraints: true });
  db.exec("PRAGMA busy_timeout = 5000");
  return db;
}

export const hashOf = (token: string) => createHash("sha256").update(token, "utf8").digest("base64url");

type Row = Record<string, unknown>;

// The where clauses with a session's token hashed, and each hash with the
// token it was made from.
function hashWhere(where: Where[] | undefined): { where: Where[] | undefined; tokens: Map<string, string> } {
  const tokens = new Map<string, string>();
  const hash = (v: unknown) => {
    if (typeof v !== "string") return v;
    const h = hashOf(v);
    tokens.set(h, v);
    return h;
  };
  return {
    where: where?.map((w) =>
      w.field === "token"
        ? ({ ...w, value: Array.isArray(w.value) ? (w.value as unknown[]).map(hash) : hash(w.value) } as Where)
        : w,
    ),
    tokens,
  };
}

// A session's row as Better Auth is given it: with the token it asked by,
// where it asked by one. A row it did not name by its token keeps the hash,
// which is no token.
function given<T>(row: T, tokens: Map<string, string>): T {
  if (!row || typeof row !== "object") return row;
  const r = row as Row;
  const token = typeof r.token === "string" ? tokens.get(r.token) : undefined;
  return (token === undefined ? row : { ...r, token }) as T;
}

function hashing<A extends DBTransactionAdapter>(adapter: A): A {
  const isSession = (model: string) => model === "session";
  const wrapped: DBTransactionAdapter = {
    ...adapter,
    create: async (args) => {
      if (!isSession(args.model)) return adapter.create(args);
      const data = args.data as Row;
      if (typeof data.token !== "string") return adapter.create(args);
      const token = data.token;
      const made = await adapter.create({ ...args, data: { ...data, token: hashOf(token) } });
      return given(made, new Map([[hashOf(token), token]]));
    },
    findOne: async (args) => {
      if (!isSession(args.model)) return adapter.findOne(args);
      const { where, tokens } = hashWhere(args.where);
      return given(await adapter.findOne({ ...args, where: where! }), tokens);
    },
    findMany: async (args) => {
      if (!isSession(args.model)) return adapter.findMany(args);
      const { where, tokens } = hashWhere(args.where);
      return (await adapter.findMany({ ...args, where })).map((row) => given(row, tokens));
    },
    count: async (args) => {
      if (!isSession(args.model)) return adapter.count(args);
      return adapter.count({ ...args, where: hashWhere(args.where).where });
    },
    update: async (args) => {
      if (!isSession(args.model)) return adapter.update(args);
      const { where, tokens } = hashWhere(args.where);
      const update = typeof args.update.token === "string" ? { ...args.update, token: hashOf(args.update.token) } : args.update;
      return given(await adapter.update({ ...args, where: where!, update }), tokens);
    },
    updateMany: async (args) => {
      if (!isSession(args.model)) return adapter.updateMany(args);
      const update = typeof args.update.token === "string" ? { ...args.update, token: hashOf(args.update.token) } : args.update;
      return adapter.updateMany({ ...args, where: hashWhere(args.where).where!, update });
    },
    delete: async (args) => {
      if (!isSession(args.model)) return adapter.delete(args);
      return adapter.delete({ ...args, where: hashWhere(args.where).where! });
    },
    deleteMany: async (args) => {
      if (!isSession(args.model)) return adapter.deleteMany(args);
      return adapter.deleteMany({ ...args, where: hashWhere(args.where).where! });
    },
    consumeOne: async (args) => {
      if (!isSession(args.model)) return adapter.consumeOne(args);
      const { where, tokens } = hashWhere(args.where);
      return given(await adapter.consumeOne({ ...args, where: where! }), tokens);
    },
    incrementOne: async (args) => {
      if (!isSession(args.model)) return adapter.incrementOne(args);
      const { where, tokens } = hashWhere(args.where);
      return given(await adapter.incrementOne({ ...args, where: where! }), tokens);
    },
  };
  return wrapped as A;
}

// The plugin that puts hashing in front of the store, for every call Better
// Auth makes, in a transaction too. The adapter is changed in place, not
// replaced: Better Auth keys its check of the store's schema by the
// adapter's identity.
export function hashedTokens(): BetterAuthPlugin {
  return {
    id: "lab-hashed-session-tokens",
    init(ctx) {
      const adapter = ctx.adapter;
      const original: DBAdapter = { ...adapter };
      Object.assign(adapter, hashing(original), {
        transaction: (callback: (trx: DBTransactionAdapter) => Promise<unknown>) =>
          original.transaction((trx) => callback(hashing(trx))),
      });
    },
  };
}

// What labd's cuts and a session's end need of the store, done through
// Better Auth's adapter.
export function storeOfSessions(adapter: () => Promise<DBAdapter>): SessionStore {
  return {
    async active(id) {
      const session = await (await adapter()).findOne<{ expiresAt: Date }>({
        model: "session", where: [{ field: "id", value: id }], select: ["expiresAt"],
      });
      return !!session && new Date(session.expiresAt).getTime() > Date.now();
    },
    async applyCut(cut: Cut) {
      const db = await adapter();
      const accounts = await db.findMany<{ userId: string }>({
        model: "account",
        where: [
          { field: "providerId", value: "github" },
          { field: "accountId", value: String(cut.account) },
        ],
      });
      for (const { userId } of accounts) {
        await db.transaction(async (trx) => {
          await trx.deleteMany({
            model: "session",
            where: [
              { field: "userId", value: userId },
              { field: "createdAt", value: cut.at, operator: "lt" },
            ],
          });
          if (!cut.erase) return;
          const user = await trx.findOne<{ createdAt: Date }>({ model: "user", where: [{ field: "id", value: userId }] });
          if (!user || new Date(user.createdAt) >= cut.at) return;
          await trx.deleteMany({ model: "session", where: [{ field: "userId", value: userId }] });
          await trx.deleteMany({ model: "account", where: [{ field: "userId", value: userId }] });
          await trx.delete({ model: "user", where: [{ field: "id", value: userId }] });
        });
      }
    },
    async deleteSession(id: string) {
      await (await adapter()).deleteMany({ model: "session", where: [{ field: "id", value: id }] });
    },
  };
}
