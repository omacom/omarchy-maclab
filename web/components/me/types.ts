import type { Schemas } from "@/lib/labd/contract";

export type AccountToken = Schemas["MeToken"];
export type TokenPeriod = Schemas["MePeriod"];
export type MacSignedIn = Schemas["MacSignedIn"];
export type Account = Schemas["MePage"];
export type TokenMade = Schemas["TokenMade"];

// A browser session of the person's, as the web keeps it.
export type BrowserSession = { id: string; began: string; last_used: string; here: boolean };

export type AccountData = { account: Account; sessions: BrowserSession[] };
