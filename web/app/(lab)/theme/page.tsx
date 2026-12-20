import { Info, Plus, TriangleAlert } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Kbd } from "@/components/ui/kbd";

// The theme, shown: its type, a colour for each Mac, the states and their
// words, and the parts. Every class name is written out in full, so that the
// build finds each utility.

// The design's type scale: a role, the utility that sets its size, and its size over its line in px.
const type = [
  {
    role: "Article H1",
    utility: "text-article-title",
    px: "26 / 34",
    className: "text-article-title font-medium tracking-heading",
  },
  {
    role: "Lab H1",
    utility: "text-page-title",
    px: "22 / 30",
    className: "text-page-title font-medium tracking-heading",
  },
  {
    role: "Stat values",
    utility: "text-stat",
    px: "20 / 28",
    className: "font-mono text-stat",
  },
  {
    role: "Job title, article H2",
    utility: "text-section",
    px: "18 / 26",
    className: "text-section font-medium tracking-heading",
  },
  {
    role: "Wordmark, panel titles",
    utility: "text-panel",
    px: "16 / 24",
    className: "text-panel font-medium tracking-heading",
  },
  {
    role: "Body and procedure",
    utility: "text-article",
    px: "14 / 24",
    className: "text-article text-ink-body",
  },
  {
    role: "Controls, navigation, table",
    utility: "text-ui",
    px: "14 / 20",
    className: "text-ui",
  },
  {
    role: "IDs, kernel, elapsed, code",
    utility: "text-id",
    px: "13 / 20",
    className: "font-mono text-id",
  },
  {
    role: "Sidebar, state, breadcrumb",
    utility: "text-caption",
    px: "13 / 20",
    className: "text-caption",
  },
  {
    role: "Log, matrix, tooltip, deltas",
    utility: "text-data",
    px: "12 / 18",
    className: "font-mono text-data",
  },
  {
    role: "Ticks, legend, shortcut",
    utility: "text-axis",
    px: "11 / 16",
    className: "font-mono text-axis",
  },
];

const macs = [
  { hue: "Teal", token: "--chart-1", className: "bg-chart-1" },
  { hue: "Chartreuse", token: "--chart-2", className: "bg-chart-2" },
  { hue: "Sky", token: "--chart-3", className: "bg-chart-3" },
  { hue: "Violet", token: "--chart-4", className: "bg-chart-4" },
  { hue: "Rose", token: "--chart-5", className: "bg-chart-5" },
  { hue: "Amber", token: "--chart-6", className: "bg-chart-6" },
];

// A state that has a colour is a dot in it before the word. The others are
// quiet text, behind a hollow dot or none.
const hollow = "border border-ink-quiet";
const states = [
  { word: "Idle", dot: "bg-status-idle" },
  { word: "Needs baseline", dot: hollow, quiet: true },
  { word: "Paused", dot: hollow, quiet: true },
  { word: "Outside its window", dot: hollow, quiet: true },
  { word: "Leased", dot: "bg-status-leased" },
  { word: "Running a job", dot: "bg-status-leased" },
  { word: "Booting", dot: "bg-status-booting" },
  { word: "Needs hands", dot: "bg-status-needs-hands" },
  { word: "Recovering", dot: "bg-status-recovering" },
  { word: "Offline", quiet: true },
  { word: "Left", quiet: true },
];

export default function Page() {
  return (
    <main className="mx-auto grid max-w-5xl gap-6 px-(--shell-gutter) pt-(--page-top) pb-16">
      <div className="grid gap-1">
        <h1 className="text-page-title">Theme</h1>
        <p className="text-ink-secondary">
          What every page of the lab is drawn with: its type, a colour for each Mac, the states and their words, and
          the parts.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Type</CardTitle>
          <CardDescription>Geist and Geist Mono, at 400 and 500.</CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="grid">
            {type.map(({ utility, role, px, className }) => (
              <li
                key={utility}
                className="flex flex-col gap-x-4 border-t border-rule-grid py-2 sm:flex-row sm:items-baseline sm:justify-between"
              >
                <span className={className}>{role}</span>
                <span className="font-mono text-id text-muted-foreground sm:shrink-0">
                  {utility} · {px}
                </span>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        <Card className="[--panel-bg:var(--panel-latency)]">
          <CardHeader>
            <CardTitle>Macs</CardTitle>
            <CardDescription>A Mac keeps its colour in every view.</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="grid gap-2">
              {macs.map(({ hue, token, className }) => (
                <li key={token} className="flex items-center gap-2">
                  <span className={`h-0.5 w-6 ${className}`} />
                  <span>{hue}</span>
                  <span className="ml-auto font-mono text-id text-muted-foreground">{token}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>States</CardTitle>
            <CardDescription>A colour never stands for a state without its word.</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="grid grid-cols-2 gap-2">
              {states.map(({ word, dot, quiet }) => (
                <li key={word} className="flex items-center gap-2 text-caption">
                  <span className={`size-(--dot-size) shrink-0 rounded-full ${dot ?? ""}`} />
                  <span className={quiet ? "text-muted-foreground" : "text-ink-body"}>{word}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Parts</CardTitle>
          <CardDescription>Hairlines, 6 px corners, and one action in the brand colour.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <Button>
              <Plus />
              New job
            </Button>
            <Button disabled>
              <Plus />
              New job
            </Button>
            <Button variant="outline">Cancel</Button>
            <Button variant="destructive">Hard reset</Button>
            <Button variant="ghost">
              Search
              <Kbd>⌘ K</Kbd>
            </Button>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <Alert variant="note">
              <Info />
              <AlertTitle>Note</AlertTitle>
              <AlertDescription>
                A Mac returns to its Known-good kernel after every boot the lab asked for.
              </AlertDescription>
            </Alert>
            <Alert variant="warning">
              <TriangleAlert />
              <AlertTitle>Warning</AlertTitle>
              <AlertDescription>
                A Hard reset restarts a Mac from outside it, whatever its own system is doing.
              </AlertDescription>
            </Alert>
          </div>

          <pre className="overflow-x-auto rounded-md border bg-panel-code p-3 font-mono text-id">
            <code>
              <span className="text-syntax-prompt">$</span> <span className="text-syntax-command">uname</span>{" "}
              <span className="text-syntax-flag">-r</span>
            </code>
          </pre>
        </CardContent>
      </Card>
    </main>
  );
}
