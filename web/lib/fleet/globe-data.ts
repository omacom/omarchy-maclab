import type { FleetMac } from "@/app/(lab)/fleet/data";
import { cityOf } from "./cities";
import type { Schemas } from "@/lib/labd/contract";
import type { GlobeMac, PersonPin } from "./globe";

// Ask only GitHub's image host, by the immutable account number labd
// supplied for a shared portrait or public Lab-owned Mac handle. Never send cookies, a token, a location or a Mac name.
const maxBytes = 96 * 1024;
async function githubAvatar(account: number): Promise<string | undefined> {
  if (!Number.isSafeInteger(account) || account <= 0) return;
  try {
    const res = await fetch(`https://avatars.githubusercontent.com/u/${account}?s=96`, {
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.timeout(1800),
    });
    const type = res.headers.get("content-type")?.split(";")[0];
    if (
      !res.ok ||
      !type ||
      !["image/png", "image/jpeg", "image/webp"].includes(type) ||
      Number(res.headers.get("content-length")) > maxBytes ||
      !res.body
    ) {
      await res.body?.cancel();
      return;
    }
    const reader = res.body.getReader();
    const parts: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maxBytes) {
        await reader.cancel();
        return;
      }
      parts.push(value);
    }
    if (size) return `data:${type};base64,${Buffer.concat(parts).toString("base64")}`;
  } catch {
    // A missing avatar or an unavailable GitHub must leave the Mac visible.
  }
}

// A short, bounded in-memory cache avoids a GitHub round trip on every live
// refresh. labd checks the share on every render, including a cache hit.
const cache = new Map<number, { until: number; image: Promise<string | undefined> }>();
function thumbnail(account: number) {
  const now = Date.now();
  for (const [id, item] of cache) if (item.until <= now) cache.delete(id);
  const hit = cache.get(account);
  if (hit) return hit.image;
  if (cache.size >= 128) cache.delete(cache.keys().next().value!);
  const image = githubAvatar(account);
  cache.set(account, { until: now + 60_000, image });
  return image;
}

export async function globeData(macs: FleetMac[]): Promise<GlobeMac[]> {
  return Promise.all(
    macs.map(async ({ row, chip, job }) => {
      const { name, picture, state, state_class, globe } = row;
      const lab = row.kind === "Lab-owned";
      const host = lab ? (globe?.host ?? "") : row.volunteer;
      const setting = globe?.city ?? "";
      const macHandle = lab && !host && globe?.handle_avatar_id ? row.handle?.handle : undefined;
      const portrait = macHandle ? globe?.handle_avatar_id : host ? globe?.avatar_id : undefined;
      return {
        name,
        picture,
        state,
        stateClass: state_class,
        joined: globe?.joined_ms,
        history: globe?.history,
        leases: globe?.leases,
        borrower: globe?.borrower,
        borrowerKey: globe?.borrower_key,
        hostKey: globe?.host_key,
        until: globe?.borrower ? row.until : undefined,
        expires: globe?.expires_ms,
        extended: globe?.extended,
        online: globe?.online,
        macosSeen: globe?.macos_seen_ms,
        switching: globe?.switching,
        restart: globe?.restart,
        restartFailed: globe?.restart_failed,
        memoryKiB: globe?.memory_kib,
        activity: globe?.activity,
        job: job?.id,
        canLease: row.can_lease,
        warning: row.can_lease ? row.warning : undefined,
        chip: row.chip || chip || "Board unknown",
        lab,
        host,
        city: cityOf(setting),
        basis: globe?.basis === "handle" || globe?.basis === "profile" || globe?.basis === "assigned" ? globe.basis : undefined,
        macHandle,
        macHandleKey: macHandle ? globe?.handle_key : undefined,
        avatar: portrait ? await thumbnail(portrait) : undefined,
        edit: globe?.edit_id
          ? { device_id: globe.edit_id, city: setting, avatar: !!globe.avatar_id && !globe.other_host, otherHost: globe.other_host }
          : undefined,
      };
    }),
  );
}

export async function globePeople(people: Schemas["GlobePerson"][] = []): Promise<PersonPin[]> {
  return Promise.all(
    people.map(async (p) => ({
      key: p.key,
      handle: p.handle,
      city: cityOf(p.city),
      avatar: p.avatar_id ? await thumbnail(p.avatar_id) : undefined,
    })),
  );
}
