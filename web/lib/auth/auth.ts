// Better Auth, as the web runs it: GitHub sign-in for who a person is, and
// the browser's session (ADR 0007; the plan's "Who a person is, and what
// they may do"). labd says what the person may do.
//
//   - GitHub only, for identity only (lib/auth/github.ts), told to labd
//     before a session is made.
//   - The store: the web's own SQLite file (lib/auth/store.ts), its tables
//     brought up to date when the web starts, holding only a hash of each
//     session's token. It is not backed up.
//   - A session ends after 30 days unused: its end moves on at most once a
//     day, when it is used. No cookie cache: an ended session stops at its
//     next request.
//   - The cookie is host-only on the Lab address and signed with the web's
//     secret, which the store never holds. The bearer plugin is never on.
//   - Better Auth's rate limit stays on, counted by the browser's address as
//     the tunnel names it.
//   - Only the routes sign-in needs are open (lib/auth/handler.ts).

import type { DatabaseSync } from "node:sqlite";
import { betterAuth, type BetterAuthOptions, type BetterAuthPlugin, type DBAdapter } from "better-auth";
import { getMigrations } from "better-auth/db/migration";
import { basePath } from "@/lib/base-path";
import { labURL } from "@/lib/lab-url";
import { setSessionStore } from "@/lib/labd/sessions";
import { githubProvider } from "./github";
import { authPath, cookiePrefix, readSecret, storeFile } from "./settings";
import { hashedTokens, openStore, storeOfSessions } from "./store";

const day = 24 * 60 * 60;

// GitHub, put in place of Better Auth's own provider: the same id and
// routes, asking for nothing but who signed in.
function labGitHub(): BetterAuthPlugin {
  return {
    id: "lab-github",
    init: () => ({ context: { socialProviders: [githubProvider()] } }),
  };
}

const stripped = { accessToken: null, refreshToken: null, idToken: null, accessTokenExpiresAt: null, refreshTokenExpiresAt: null, scope: null };

export function authOptions(db: DatabaseSync, secret: string) {
  return {
    appName: "Omarchy Mac Lab",
    baseURL: labURL().origin,
    basePath: authPath(),
    secret,
    database: db,
    telemetry: { enabled: false },
    emailAndPassword: { enabled: false },
    session: {
      expiresIn: 30 * day,
      updateAge: day,
      cookieCache: { enabled: false },
    },
    account: {
      accountLinking: { enabled: false },
      updateAccountOnSignIn: false,
      storeAccountCookie: false,
    },
    user: {
      changeEmail: { enabled: false },
      deleteUser: { enabled: false },
    },
    rateLimit: { enabled: true, storage: "memory" },
    advanced: {
      // Its checks of a write's origin and of every address a sign-in is to
      // return to stay on wherever it runs, in a test too.
      disableOriginCheck: false,
      disableCSRFCheck: false,
      cookiePrefix: cookiePrefix(),
      ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] },
    },
    // Where a sign-in that went wrong ends: the sign-in page, which says why.
    onAPIError: { errorURL: `${labURL().origin}${basePath}/sign-in` },
    databaseHooks: {
      // No browser name and no address is kept for a session.
      session: { create: { before: async (session) => ({ data: { ...session, ipAddress: null, userAgent: null } }) } },
      // GitHub's token is not kept.
      account: {
        create: { before: async (account) => ({ data: { ...account, ...stripped } }) },
        update: { before: async (account) => ({ data: { ...account, ...stripped } }) },
      },
    },
    plugins: [labGitHub(), hashedTokens()],
  } satisfies BetterAuthOptions;
}

function make(db: DatabaseSync, secret: string) {
  return betterAuth(authOptions(db, secret));
}

export type Auth = ReturnType<typeof make>;

// The store as Better Auth reaches it: through the hashing of tokens.
export const adapterOf = async (a: Auth) => (await a.$context).adapter as unknown as DBAdapter;

// Brings the store's tables up to date: Better Auth's migrations only ever
// add a table or a column.
export async function migrate(db: DatabaseSync, secret: string) {
  const { runMigrations } = await getMigrations(authOptions(db, secret));
  await runMigrations();
}

// Better Auth over the store at path, its tables brought up to date.
export async function startAuth(path: string, secret: string): Promise<Auth> {
  const db = openStore(path);
  try {
    await migrate(db, secret);
    const made = make(db, secret);
    // Better Auth sets itself up in the background: a failure there is this
    // start's failure, not a later request's.
    await made.$context;
    return made;
  } catch (err) {
    db.close();
    throw err;
  }
}

// The web's one instance, made the first time it is asked for, and kept
// where every part of the built app finds the same one.
const slot = globalThis as { labWebAuth?: Promise<Auth> };

export function auth(): Promise<Auth> {
  slot.labWebAuth ??= (async () => {
    const made = await startAuth(storeFile(), await readSecret("auth-secret"));
    setSessionStore(storeOfSessions(() => adapterOf(made)));
    return made;
  })().catch((err: unknown) => {
    slot.labWebAuth = undefined;
    throw err;
  });
  return slot.labWebAuth;
}
