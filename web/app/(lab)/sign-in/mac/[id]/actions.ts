"use server";

import { notFound } from "next/navigation";
import { approve } from "./data";

// The one write of the page: the approval of the sign-in at that address.
// labd takes it once, and only from the account that ran the command.
export async function approveSignIn(id: string) {
  const ended = await approve(id);
  if (!ended) notFound();
  return ended;
}
