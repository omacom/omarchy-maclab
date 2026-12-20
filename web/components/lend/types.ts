// Lending a Mac, as the pages show it. labd has no JSON for these yet:
// ticket 138 adds it, from what labd's own pages show today
// (internal/server/page_lend.go, lendPage, and lend_session.go,
// lendConfirmPage), and these are those pages' members.

// The terms: their one line, their date and the SHA-256 of their text,
// which a Volunteer accepts by sending it back.
export type Terms = { line: string; date: string; sha256: string };

export type LendAsked = { when: string; model: string; reason: string };

export type LendModel = { id: string; name: string };

export type Lend = {
  terms: Terms;
  // The Lab address, and where labd serves lab's install line: <address>/install/lab.
  address: string;
  install_url: string;
  signed_in: boolean;
  // Leave to lend. Without it, the Request to lend that waits or was declined.
  leave: boolean;
  waiting: LendAsked | null;
  declined: LendAsked | null;
  models: LendModel[];
  // Lends counts toward cap, which is 0 for a Maintainer.
  lends: number;
  cap: number;
  at_cap: boolean;
};

// The confirmation page before a code is entered.
export type LendConfirm = { terms: Terms; handle: string; address: string; preview: boolean };

// What a code from `lab lend` opens: the Mac to confirm, or, for a person
// without leave to lend, the Request to lend to send first.
export type LendCode = {
  code: string;
  model_id: string;
  model_name: string;
  name: string;
  // The account the Mac is signed in as now, when it is another's.
  replacing_handle: string;
  replacing_account_id: number;
  replacing_signed_at: number;
};

export type LendNeedsRequest = { model_id: string; model_name: string; waiting: LendAsked | null; declined: LendAsked | null };

export type CodeAnswer = { lend: LendCode } | { request: LendNeedsRequest } | { refused: string };

// The body of "Accept terms and lend this Mac", the fields of labd's form.
export type LendApproval = {
  code: string;
  name: string;
  accept_terms: string;
  replace_signin?: "yes";
  replace_account_id?: number;
  replace_signed_at?: number;
};

// The answer once lent or cancelled: labd's sentence, and whether My Macs
// has the Mac now.
export type LendDone = { done: string; my_macs: boolean };
