import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { expect } from "vitest";
import type { Labd } from "./labd";

// Check only a predicate, so a failure never dumps a record or a token.
// A browser click can finish before labd commits the write.
export function records(labd: Labd) {
  const data = join(labd.socket, "../../data");
  return async (what: string, check: string | (() => boolean | Promise<boolean>), ...args: SQLInputValue[]) => {
    await expect.poll(() => {
      if (typeof check === "function") return check();
      const db = new DatabaseSync(join(data, "labd.db"), { readOnly: true });
      try {
        db.prepare("ATTACH DATABASE ? AS published").run(join(data, "reports.db"));
        db.function("macos_runs", () => readFileSync(join(data, "macos-runs.json"), "utf8"));
        return db.prepare("SELECT (" + check + ") AS ok").get(...args)?.ok === 1;
      } finally {
        db.close();
      }
    }, { message: "labd did not confirm " + what, timeout: 5000, interval: 50 }).toBe(true);
  };
}

export const held = "SELECT json_extract(data,'$.lease.account_id') = 8102 FROM devices WHERE name='m1-pro'";
export const free = "SELECT json_extract(data,'$.lease') IS NULL FROM devices WHERE name='m1-pro'";
export const closed = "SELECT json_extract(data,'$.window_wanted.rules') = '[]' FROM devices WHERE name='vol-air'";
export const publishedJob = "EXISTS(SELECT 1 FROM published.reports WHERE lab_job='j-test')";
export const requestState = "SELECT state = ? FROM requests_to_lend WHERE account_id=3005 ORDER BY id DESC LIMIT 1";
export const proved = "EXISTS(SELECT 1 FROM sightings WHERE mac='study-pro' AND rid=0 AND proved=1)";
export const rerunQueued = "EXISTS(SELECT 1 FROM jobs WHERE device='bench-pro' AND json_extract(data,'$.spec.performance.rerun')=1 AND json_extract(data,'$.spec.performance.release')='9.9')";
