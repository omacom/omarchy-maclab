// @vitest-environment jsdom

import { AppRouterContext, type AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";
import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, test, vi } from "vitest";
import FleetPage from "@/app/(lab)/fleet/page";
import JobPage from "@/app/(lab)/jobs/[id]/page";
import JobsPage from "@/app/(lab)/jobs/page";
import LendConfirmPage from "@/app/(lab)/lend/confirm/page";
import LendPage from "@/app/(lab)/lend/page";
import MacPage from "@/app/(lab)/macs/[name]/page";
import MePage from "@/app/(lab)/me/page";
import MyMacsPage from "@/app/(lab)/my-macs/page";
import ConfigurationPage from "@/app/(lab)/performance/[board]/[cores]/page";
import PerformancePage from "@/app/(lab)/performance/page";
import { refusedStyles } from "@/test/served-styles";

// Every page, as the server sends it, carries no style the production
// policy refuses: Recharts and the like size themselves with style
// attributes, which the browser drops and reports. (The Results pages are
// checked in test/results/render.tsx, as they are rendered.)

type Page = (props: never) => Promise<ReactNode>;
const router = { back: vi.fn(), forward: vi.fn(), refresh: vi.fn(), push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() } as unknown as AppRouterInstance;

async function served(page: Page, viewer: string, params: Record<string, string> = {}, search: Record<string, string> = {}) {
  vi.stubEnv("LAB_WEB_FIXTURES", "1");
  vi.stubEnv("LAB_WEB_FIXTURE_VIEWER", viewer);
  const tree = await page({ params: Promise.resolve(params), searchParams: Promise.resolve(search) } as never);
  return renderToString(<AppRouterContext.Provider value={router}>{tree}</AppRouterContext.Provider>);
}

afterEach(() => vi.unstubAllEnvs());

const pages: [string, Page, string, Record<string, string>?, Record<string, string>?][] = [
  ["Performance, public", PerformancePage, "signed-out"],
  ["Performance, Maintainer", PerformancePage, "maintainer"],
  ["a Configuration, public", ConfigurationPage, "signed-out", { board: "j314s", cores: "10c-16g" }],
  ["a Configuration, M team", ConfigurationPage, "m-team", { board: "j414c", cores: "12c-38g" }],
  ["Fleet, M team", FleetPage, "m-team"],
  ["Fleet with a Mac's job, Maintainer", FleetPage, "maintainer", {}, { mac: "m2-max" }],
  ["a Mac's page", MacPage, "admin", { name: "m4-max" }],
  ["a Mac's Live tab", MacPage, "maintainer", { name: "m2-max" }, { tab: "live" }],
  ["Jobs", JobsPage, "maintainer"],
  ["a running job", JobPage, "maintainer", { id: "1047" }],
  ["My Macs", MyMacsPage, "volunteer"],
  ["My account", MePage, "volunteer"],
  ["Lend a Mac", LendPage, "volunteer"],
  ["Lend a Mac, confirm", LendConfirmPage, "volunteer"],
];

describe("a served page", () => {
  test.each(pages)("%s has no style the policy refuses", async (_, page, viewer, params, search) => {
    const html = await served(page, viewer, params, search);
    expect(html.length).toBeGreaterThan(200);
    expect(refusedStyles(html)).toEqual([]);
  });

  test("refusedStyles finds a style attribute and a style element without the nonce", () => {
    expect(refusedStyles('<div style="width:100%"></div><style>a{}</style><style nonce="n">b{}</style>')).toEqual(['<div style="width:100%">', "<style>"]);
    expect(refusedStyles('<style nonce="old">a{}</style><style nonce="n">b{}</style>', "n")).toEqual(['<style nonce="old">']);
  });
});

test("Mine includes Accept when labd sends changed terms", async () => {
  const html = await served(FleetPage, "m-team", {}, { show: "mine", fixture: "terms" });
  expect(html).toContain('id="terms-changed"');
  expect(html).toContain("Accept");
});
