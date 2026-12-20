import type { ChangedTerms } from "@/components/my-macs/types";

// A person's own account as the page shows it. labd has no JSON for it yet:
// ticket 137 adds it, from what labd's own page shows today
// (internal/server/page_me.go, mePage), and these are that page's members.
// The browser sessions are the web's own (Better Auth, ticket 144).

export type AccountToken = {
  id: number;
  name: string;
  made: string;
  // "" for a token that never expires (never).
  expires: string;
  period: string;
  last_used: string;
  // Where it was last used from: the person's own, shown to them alone.
  address: string;
  expired: boolean;
  never: boolean;
};

export type TokenPeriod = { value: string; label: string; default: boolean };

// A Mac signed in as the person (Mac sign-in).
export type MacSignedIn = { id: number; model: string; since: string; reports: string };

export type Account = {
  handle: string;
  kind: string;
  allows: string;
  // The lab's changed terms, while the person's Macs wait for them.
  terms: ChangedTerms | null;
  tokens: AccountToken[];
  count: number;
  cap: number;
  periods: TokenPeriod[];
  // labd's sentence for End all access, which counts what stops.
  end_all: string;
  macs: MacSignedIn[];
  // Whether the Macs' runs are Verified runs: the person is on the M team.
  counted: boolean;
  forget_asked: string;
  forget_by: string;
};

// A browser session of the person's, as the web keeps it.
export type BrowserSession = { id: string; began: string; last_used: string; here: boolean };

export type AccountData = { account: Account; sessions: BrowserSession[] };

// A Lab token just made: its value is in this one answer only.
export type TokenMade = { name: string; secret: string; expires: string };
