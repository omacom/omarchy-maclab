import Link from "@/components/link";
import type { Home } from "@/app/(lab)/data";
import { CopyButton } from "@/components/docs/copy-button";
import { RefreshWhileVisible } from "@/components/live/refresh";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

const link = "text-link underline underline-offset-2 hover:text-link-hover";

// The home page, for anyone: what the lab is, and the line that installs lab.
export function HomeShown({ home }: { home: Home }) {
  return (
    <>
      <div className="grid gap-1">
        <h1 className="text-page-title">Omarchy Mac Lab</h1>
        <p className="text-ink-secondary">What works on each Apple Silicon Mac under Omarchy, tested on real machines.</p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Install</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3 text-article text-ink-body">
          <p>
            Run it on Omarchy on your Apple Silicon Mac to lend a Test machine or test the hardware. Lending is for{" "}
            <strong className="font-medium text-foreground">Test machines only</strong>: nothing on the Mac you cannot
            afford to lose or have read (
            <Link href="/terms" className={link}>
              what the lab may do
            </Link>
            ).
          </p>
          <div className="flex items-start gap-2 rounded-md border bg-panel-code p-3">
            <pre tabIndex={0} className="min-w-0 flex-1 overflow-x-auto font-mono text-id">
              <code>
                <span className="text-syntax-prompt">$</span> <span className="text-syntax-command">{home.install}</span>
              </code>
            </pre>
            <CopyButton text={home.install} label="Copy the install command" />
          </div>
          <p className="text-ink-secondary">
            The installer downloads the latest release of <code className="font-mono text-id">lab</code>, Omarchy Mac
            Lab&apos;s command, verifies its signature, installs it for your user, and asks whether to lend this Mac, run{" "}
            <code className="font-mono text-id">lab test</code>, or both.{" "}
            <a href="https://github.com/omacom/omarchy-maclab" className={link}>
              Source, releases and the release signing key
            </a>
            .
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Privacy</CardTitle>
        </CardHeader>
        <CardContent className="text-article text-ink-body">
          <p>
            Reports never carry serial numbers, MAC addresses, hostnames, user names, Wi-Fi network names, IP addresses
            or disk identifiers. Every upload comes with a deletion link that removes it for good.
          </p>
        </CardContent>
      </Card>
      <RefreshWhileVisible />
    </>
  );
}
