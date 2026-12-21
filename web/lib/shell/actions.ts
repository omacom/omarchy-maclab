"use server";

import { headers } from "next/headers";
import { forWrite } from "@/lib/labd/answer";
import { callLabd } from "@/lib/labd/client";
import { currentViewer } from "@/lib/labd/viewer";
import { recordsFor } from "./records";

export async function lookUp() {
  return recordsFor(await currentViewer(), await headers());
}

export async function acceptTerms(sha256: string) {
  if (typeof sha256 !== "string" || !sha256) return { refused: "Read the terms before accepting." };
  const viewer = await currentViewer();
  const result = await forWrite(
    await callLabd(viewer, "POST /api/my-macs/accept-terms", { body: { accept_terms: sha256 } }, await headers()),
    viewer,
    "/me",
  );
  return result.ok ? result.data : { refused: result.sentence };
}
