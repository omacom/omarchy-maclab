"use server";

import type { Schemas } from "@/lib/labd/contract";
import { type FormAnswer, notReached } from "@/lib/forms";
import { connected, post } from "@/lib/people/labd";

export async function shareOnGlobe(name: string, body: Schemas["GlobeBody"]): Promise<FormAnswer> {
  if (!connected()) return { refused: notReached };
  if (
    !/^[a-z0-9][a-z0-9-]{0,40}$/.test(name) ||
    !body?.device_id ||
    typeof body.avatar !== "boolean" ||
    typeof body.city !== "string" ||
    !/^\d{0,10}$/.test(body.city)
  ) {
    return { refused: "Choose a location from the list or remove the current one." };
  }
  return post("/fleet", "POST /api/macs/{name}/globe", { params: { name }, body });
}

export async function shareMyPin(body: Schemas["GlobeProfile"]): Promise<FormAnswer> {
  if (!connected()) return { refused: notReached };
  if (typeof body?.avatar !== "boolean" || typeof body.city !== "string" || !/^\d{0,10}$/.test(body.city))
    return { refused: "Choose a location from the list or remove the current one." };
  return post("/fleet", "POST /api/me/globe", { body: { city: body.city, avatar: body.avatar } });
}

export async function restartMac(name: string, body: Schemas["FleetBootBody"]): Promise<import("@/lib/fleet/types").Done> {
  if (!connected()) return { done: false, said: notReached };
  if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(name) || !["omarchy", "macos"].includes(body?.target) || typeof body?.ticket !== "string" || !/^[0-9a-f]{32}$/.test(body.ticket))
    return { done: false, said: "Refresh Fleet before restarting this Mac." };
  const answer = await post("/fleet", "POST /api/macs/{name}/boot", { params: { name }, body: { target: body.target, ticket: body.ticket } });
  return "refused" in answer ? { done: false, said: answer.refused } : { done: true, said: "Restart requested." };
}
