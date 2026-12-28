// What sign-in through the web is set up with, read from the process's
// environment and the web's own files. None of it is a secret but the files
// it names.

import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";

// Tests can run the web without the sign-in store.
export const signInOn = () => process.env.LAB_WEB_SIGN_IN !== "off";
export const cookiePrefix = () => "lab";
export const authPath = () => "/auth";

// The sign-in store: SQLite, the web's own, not backed up.
export const storeFile = () => process.env.LAB_WEB_AUTH_DB || "/var/lab-web/data/auth.db";

// The web's secrets: the folder the mini's set-up makes for the web's user
// alone, with the web's own secret (auth-secret) and its copy of labd's
// GitHub OAuth app (github-client-id, github-client-secret).
const secretsDir = () => process.env.LAB_WEB_SECRETS || "/var/lab-web/secrets";

// One of the web's secret files, read whole and trimmed. A file anyone but
// the web's user could read is refused.
export async function readSecret(name: string): Promise<string> {
  const path = join(/* turbopackIgnore: true */ secretsDir(), name);
  const st = await lstat(/* turbopackIgnore: true */ path).catch(() => undefined);
  if (!st?.isFile()) throw new Error(`${path} is no plain file`);
  if (st.uid !== process.getuid?.()) throw new Error(`${path} is not the web's user's`);
  if ((st.mode & 0o077) !== 0) throw new Error(`${path} can be read by other accounts: chmod 600 it`);
  const value = (await readFile(/* turbopackIgnore: true */ path, "utf8")).trim();
  if (!value) throw new Error(`${path} is empty`);
  return value;
}

// GitHub, where a person signs in and where the web asks who they are. A
// test names a stand-in with LAB_WEB_GITHUB_URL, on a loopback address
// only, which serves both.
export function github(): { web: string; api: string } {
  const asked = process.env.LAB_WEB_GITHUB_URL;
  if (!asked) return { web: "https://github.com", api: "https://api.github.com" };
  const url = new URL(asked);
  if (url.protocol !== "http:" || !/^(127(\.\d{1,3}){3}|\[::1\])$/.test(url.host.replace(/:\d+$/, ""))) {
    throw new Error("LAB_WEB_GITHUB_URL names a stand-in on a loopback address, and nothing else");
  }
  return { web: url.origin, api: url.origin };
}
