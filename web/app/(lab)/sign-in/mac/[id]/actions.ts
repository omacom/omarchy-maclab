"use server";

import { approve } from "./data";

// The one write of the page: the approval of the sign-in at that address.
// labd takes it once, and only from the account that ran the command.
export async function approveSignIn(id: string) {
  return approve(id);
}
