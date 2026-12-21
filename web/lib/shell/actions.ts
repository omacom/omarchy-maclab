"use server";

import { headers } from "next/headers";
import { forWrite } from "@/lib/labd/answer";
import { callLabd } from "@/lib/labd/client";
import { currentViewer } from "@/lib/labd/viewer";
import { recordsFor } from "./records";

export async function lookUp() {
  return recordsFor(await currentViewer(), await headers());
}

export async function acceptTerms() {
  const viewer = await currentViewer();
  const result = await forWrite(
    await callLabd(viewer, "POST /api/my-macs/accept-terms", {}, await headers()),
    viewer,
    "/me",
  );
  return result.ok ? result.data : { refused: result.sentence };
}
