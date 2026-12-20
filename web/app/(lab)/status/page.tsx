import type { Metadata } from "next";
import { headers } from "next/headers";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { forPage } from "@/lib/labd/answer";
import { callLabd } from "@/lib/labd/client";
import { currentViewer } from "@/lib/labd/viewer";

export const metadata: Metadata = { title: "Status · Omarchy Mac Lab" };

// The lab's parts as labd last saw them, for anyone: the first page the web
// renders from labd. It says what labd's own /status says.
export default async function StatusPage() {
  const viewer = await currentViewer();
  const status = await forPage(await callLabd(viewer, "GET /api/status", {}, await headers()), viewer, "/status");

  return (
    <main className="mx-auto grid max-w-3xl gap-6 px-(--shell-gutter) pt-(--page-top) pb-16">
      <h1 className="text-page-title">Status</h1>
      {"sentence" in status ? (
        <p role="alert">{status.sentence}</p>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>The lab&apos;s parts</CardTitle>
            <CardDescription>
              {status.data.looked
                ? `Looked at ${status.data.looked}. `
                : "The lab has just started and has not looked yet. "}
              The lab looks once a minute; times are Brisbane&apos;s.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-[max-content_1fr] gap-x-6">
              {(status.data.parts ?? []).map((part) => (
                <div key={part.name} className="col-span-2 grid grid-cols-subgrid border-t border-rule-grid py-2">
                  <dt className="text-ink-secondary">{part.name}</dt>
                  <dd
                    className={
                      part.state === "bad"
                        ? "text-destructive"
                        : part.state === "none"
                          ? "text-muted-foreground"
                          : "text-ink-body"
                    }
                  >
                    {part.text}
                  </dd>
                </div>
              ))}
            </dl>
          </CardContent>
        </Card>
      )}
    </main>
  );
}
