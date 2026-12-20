import { CloudOff } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { RefreshWhileVisible } from "@/components/live/refresh";

// What a page shows while the lab is Dark: the web is up, and labd does not
// answer it. When the mini, its tunnel or the home connection is gone,
// Cloudflare's own page is all a visitor gets (spec, "While Dark").
export function DarkNotice() {
  return (
    <Card role="alert" className="[--panel-bg:var(--panel-warning)]">
      <CardHeader>
        <div className="flex items-center gap-2">
          <CloudOff aria-hidden="true" className="size-4 text-warning" />
          <CardTitle>Omarchy Mac Lab cannot be reached right now</CardTitle>
        </div>
      </CardHeader>
      <CardContent className="grid gap-2 text-article text-ink-body">
        <p>The lab is Dark. Its Macs keep trying, and say so when it is back.</p>
        <p>
          A test runs in full on any Mac without the lab: only its upload waits. Upload it later with{" "}
          <code className="font-mono text-id whitespace-nowrap">omarchy-m-test --upload &lt;path&gt;</code>.
        </p>
        <p>No Mac can be Hard reset until the lab is back.</p>
        <p className="text-caption text-muted-foreground">This page tries again every minute.</p>
      </CardContent>
      <RefreshWhileVisible />
    </Card>
  );
}
