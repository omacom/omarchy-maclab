// GitHub as the web's sign-in asks it: for who a person is and nothing else.
// No scope is asked for; only the account id and the handle are read, and
// the token GitHub gives is used once, to read them, and never kept.
//
// Before a session is made, labd is told who signed in (lib/labd/sessions.ts):
// it refuses a Blocked account, and its answer carries the person's cuts not
// yet applied, which are applied first. For a Forgotten person that erases
// the old account, so that the sign-in makes a new one. This is done where
// Better Auth asks for an account's own fields, which comes after GitHub
// says who signed in and before Better Auth looks the person up.

import { APIError } from "better-auth";
import { createAuthorizationURL, type OAuthProvider, validateAuthorizationCode } from "better-auth/oauth2";
import { sentenceOf } from "@/lib/labd/answer";
import { signIn } from "@/lib/labd/sessions";
import { noteRefusal } from "./refusals";
import { github, readSecret } from "./settings";

// The address Better Auth must keep for a person, which the store holds in
// place of one: made from the account id, under .invalid, which no mail
// reaches.
export const placeholderEmail = (account: string) => `${account}@github.invalid`;

// The code Better Auth's callback sends the sign-in page on a refusal of
// labd's; the page shows the sentence the error's description names.
export const refusedCode = "LAB_REFUSED";

type Profile = { id: number; login: string };

// Better Auth hands a provider's account fields the person it was given
// without their account id: this tells which account each was made for.
const accountOf = new WeakMap<object, Profile>();

async function client() {
  try {
    return { clientId: await readSecret("github-client-id"), clientSecret: await readSecret("github-client-secret") };
  } catch (err) {
    console.error(`web: sign-in: no GitHub OAuth app: ${(err as Error).message}`);
    throw new APIError("SERVICE_UNAVAILABLE", { message: "Sign-in is not set up on this lab yet." });
  }
}

async function profileOf(accessToken: string): Promise<Profile | null> {
  const res = await fetch(`${github().api}/user`, {
    headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/vnd.github+json", "User-Agent": "lab-web" },
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
  }).catch(() => undefined);
  if (!res?.ok) return null;
  const body = (await res.json().catch(() => null)) as Partial<Profile> | null;
  if (!body || !Number.isSafeInteger(body.id) || (body.id as number) <= 0 || typeof body.login !== "string" || !body.login) {
    return null;
  }
  return { id: body.id as number, login: body.login };
}

// labd is told who signed in. A refusal ends the sign-in on the sign-in
// page, with labd's sentence, and nothing is made.
async function tellLabd(account: number, handle: string): Promise<undefined> {
  const told = await signIn(account, handle, async () => undefined);
  if (told.ok) return undefined;
  const sentence =
    told.called.ok === false && told.called.refusal.kind === "blocked"
      ? told.called.refusal.sentence
      : sentenceOf(told.called.ok === false ? told.called.refusal : { kind: "unreachable" });
  throw new APIError("FORBIDDEN", { code: refusedCode, message: noteRefusal(sentence) });
}

export function githubProvider(): OAuthProvider<Profile> {
  const options = {
    clientId: "",
    // A later sign-in brings the handle GitHub has now.
    overrideUserInfoOnSignIn: true,
    getAccountFields: (_tokens: unknown, user: object) => {
      const profile = accountOf.get(user);
      if (!profile) throw new APIError("BAD_REQUEST", { message: "GitHub did not say who signed in." });
      return tellLabd(profile.id, profile.login);
    },
  };
  return {
    id: "github",
    name: "GitHub",
    accountSubject: ({ profile }) => profile.id,
    async createAuthorizationURL({ state, codeVerifier, redirectURI }) {
      const { clientId, clientSecret } = await client();
      return createAuthorizationURL({
        id: "github",
        options: { clientId, clientSecret },
        authorizationEndpoint: `${github().web}/login/oauth/authorize`,
        scopes: [],
        state,
        codeVerifier,
        redirectURI,
      });
    },
    async validateAuthorizationCode({ code, codeVerifier, redirectURI }) {
      const { clientId, clientSecret } = await client();
      return validateAuthorizationCode({
        code,
        codeVerifier,
        redirectURI,
        options: { clientId, clientSecret },
        tokenEndpoint: `${github().web}/login/oauth/access_token`,
      });
    },
    async getUserInfo(tokens) {
      if (!tokens.accessToken) return null;
      const profile = await profileOf(tokens.accessToken);
      if (!profile) return null;
      const user = { name: profile.login, email: placeholderEmail(String(profile.id)), emailVerified: false };
      accountOf.set(user, profile);
      return { user, data: profile };
    },
    options,
  };
}
