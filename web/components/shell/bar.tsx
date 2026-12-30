"use client";

import { flushSync } from "react-dom";
import { Menu, Search, X } from "lucide-react";
import Link from "@/components/link";
import { usePathname } from "next/navigation";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { LabFooter } from "@/components/lab-footer";
import { LiveProvider } from "@/components/live/provider";
import { OmarchyMark } from "@/components/omarchy-mark";
import { HeaderSignInLink } from "@/components/sign-in/header-sign-in-link";
import { docsHost } from "@/lib/docs/address";
import { useRefresh, useLiveState } from "@/lib/live";
import { TermsChanged } from "@/components/my-macs/terms-changed";
import { acceptTerms, lookUp } from "@/lib/shell/actions";
import type { ShellData } from "@/lib/shell/data";
import { commands, installHome, type Destination, type Section } from "@/lib/shell/navigation";

import { CommandRegistry, useActions } from "./commands";

type Panel = "Search" | "Sections" | "Account";
const control = "inline-flex h-8 shrink-0 items-center justify-center gap-2 rounded-md px-2 hover:bg-accent";
const item = "block rounded-md px-3 py-2 hover:bg-accent focus-visible:bg-accent";

function RefreshOnArrival({ path, signIn }: { path: string; signIn: boolean }) {
  const previous = useRef(path);
  const refresh = useRefresh();
  // A layout persists across navigations. Ask again for cuts, changed terms
  // and sections on arrival, without replacing the document or its stream.
  useEffect(() => {
    if (previous.current === path) return;
    previous.current = path;
    if (signIn) refresh();
  }, [path, refresh, signIn]);

  return null;
}

export function Shell({ data, signIn, children }: { data: ShellData; signIn: boolean; children: ReactNode }) {
  const path = usePathname();
  const { terms } = data;
  return (
    <LiveProvider role={data.role}>
      <RefreshOnArrival path={path} signIn={signIn} />
      <CommandRegistry>
        <div className="flex min-h-dvh flex-col">
          <Bar
            key={JSON.stringify([path, data.handle, data.role, data.sections])}
            path={path}
            data={data}
            signIn={signIn}
          />
          <div data-lab-content="" className="flex-1">
            {terms && path !== "/me" && path !== "/my-macs" && (
              <aside aria-label="Changed terms" className="mx-auto w-full max-w-5xl px-(--shell-gutter) pt-4">
                <TermsChanged terms={terms} accept={acceptTerms} />
              </aside>
            )}
            {children}
          </div>
          {children && <LabFooter />}
        </div>
      </CommandRegistry>
    </LiveProvider>
  );
}

function current(section: Section, path: string) {
  return section.pages.some(
    ({ href }) =>
      path === href ||
      (path === "/" && href === installHome) ||
      path.startsWith(href + "/") ||
      (href === "/fleet" && path.startsWith("/macs/")) ||
      (href === "/results" && path.startsWith("/reports/")),
  );
}

const liveSign = {
  connected: { label: "Live", title: "This page updates as changes happen." },
  reconnecting: { label: "Reconnecting", title: "Trying to restore live updates. This page may be out of date." },
  "refresh-only": {
    label: "Updates every minute",
    title: "This page checks for changes every minute while you’re viewing it.",
  },
};

function Bar({ path, data, signIn }: { path: string; data: ShellData; signIn: boolean }) {
  const live = useLiveState();
  const sign = liveSign[live];
  const [panel, open] = useState<Panel>();
  const { handle, role, sections } = data;
  const initials = handle?.slice(0, 2).toUpperCase();
  const pages = commands(sections);
  if (signIn && !handle) pages.push({ label: "Sign in", href: "/sign-in" });
  if (pages.some(p => p.href === "/me")) pages.push({ label: "Confirm lending", href: "/lend/confirm" });
  useEffect(() => {
    function key(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        open("Search");
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);

  return (
    <header className="text-caption">
      <div className="flex h-(--shell-height) items-center gap-1 border-b px-3 sm:gap-3 sm:px-(--shell-gutter)">
        <Link href="/" className="flex shrink-0 items-center gap-2.5 text-panel font-medium tracking-heading">
          <OmarchyMark />
          <span className="max-sm:sr-only">Omarchy Mac Lab</span>
        </Link>
        <nav aria-label="Lab and Docs" className="flex rounded-md border border-input p-0.5">
          <Link
            href="/"
            aria-current="page"
            className="rounded-[4px] bg-surface-selected px-2 py-1 font-medium"
          >
            Lab
          </Link>
          <a href={"https://" + docsHost + "/"} className="rounded-[4px] px-2 py-1 hover:bg-accent">
            Docs
          </a>
        </nav>
        <nav aria-label="Sections" className={`hidden h-full grow items-center justify-center gap-3 ${sections.length <= 7 ? "min-[1200px]:flex" : "min-[1440px]:flex"}`}>
          {sections.map((s) => (
            <Link
              key={s.href}
              href={s.href}
              aria-current={current(s, path) ? "location" : undefined}
              className="flex h-full items-center border-b-2 border-transparent px-1 whitespace-nowrap text-ink-secondary hover:text-foreground aria-[current=location]:border-brand aria-[current=location]:text-brand"
            >
              {s.label}
            </Link>
          ))}
        </nav>
        <button
          className={control + (sections.length <= 7 ? " min-[1200px]:hidden" : " min-[1440px]:hidden")}
          aria-label="Sections"
          aria-haspopup="dialog"
          onClick={() => open("Sections")}
        >
          <Menu size={16} />
        </button>
        <span role="status" aria-label={sign.label} title={sign.title} className="ml-auto flex items-center gap-2 text-muted-foreground">
          <span
            className={
              "size-2 rounded-full " +
              (live === "connected"
                ? "bg-status-idle"
                : live === "reconnecting"
                  ? "bg-chart-6"
                  : "border border-current")
            }
          />
          <span className="max-lg:sr-only">{sign.label}</span>
        </span>
        <button
          className={control}
          aria-label="Search ⌘ K"
          aria-haspopup="dialog"
          aria-keyshortcuts="Meta+k Control+k"
          onClick={() => open("Search")}
        >
          <Search size={16} />
          <span className="max-md:hidden">Search</span>{" "}
          <kbd className="rounded border px-1 text-muted-foreground max-md:hidden">⌘ K</kbd>
        </button>
        {handle ? (
          <button
            aria-haspopup="dialog"
            aria-label={`Account for @${handle} · ${role} · ${initials}`}
            onClick={() => open("Account")}
            className="grid size-8 shrink-0 place-items-center rounded-full border bg-surface-selected font-medium hover:bg-accent"
          >
            <span aria-hidden>{initials}</span>
          </button>
        ) : (
          signIn && <HeaderSignInLink />
        )}
        {panel && (
          <Overlay key={panel} title={panel} close={() => open(undefined)}>
            {panel === "Search" ? (
              <Palette pages={pages} signedIn={!!handle} close={() => open(undefined)} account={() => open("Account")} />
            ) : panel === "Sections" ? (
              <nav aria-label="All sections">
                {sections.map((s) => (
                  <Link
                    className={item + " aria-[current=location]:text-brand"}
                    key={s.href}
                    href={s.href}
                    aria-current={current(s, path) ? "location" : undefined}
                  >
                    {s.label}
                  </Link>
                ))}
              </nav>
            ) : (
              <>
                <p className="border-b px-3 pb-3 text-ink-secondary">
                  @{handle} · {role}
                </p>
                {pages
                  .filter((p) => ["/me", "/my-macs", "/lend"].includes(p.href))
                  .map((p) => (
                    <Link key={p.href} className={item} href={p.href}>
                      {p.label}
                    </Link>
                  ))}
                <form method="post" action={"/auth/sign-out"}>
                  <button className={item + " w-full text-left"}>Sign out</button>
                </form>
              </>
            )}
          </Overlay>
        )}
      </div>
      {role === "Signed in, no role" && (
        <p className="border-b px-(--shell-gutter) py-2 text-ink-secondary">
          You have no role yet. Ask a Maintainer for access.
          {pages.some((p) => p.href === "/lend") && (
            <>
              {" "}
              You can also{" "}
              <Link href="/lend" className="text-link underline">
                ask to lend a Mac
              </Link>
              .
            </>
          )}
        </p>
      )}
    </header>
  );
}

function Overlay({ title, close, children }: { title: Panel; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    const trigger = document.activeElement;
    dialog.showModal();
    dialog.querySelector("input")?.focus();
    return () => {
      dialog.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={close}
      onClick={(event) => {
        if (event.target === ref.current || (event.target as Element).closest("a")) close();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          close();
          return;
        }
        if (!["ArrowDown", "ArrowUp"].includes(event.key)) return;
        const choices = Array.from(
          event.currentTarget.querySelectorAll<HTMLElement>("input,a,form button,[data-command]"),
        );
        if (!choices.length) return;
        event.preventDefault();
        const index = choices.indexOf(document.activeElement as HTMLElement);
        choices[(index + (event.key === "ArrowDown" ? 1 : -1) + choices.length) % choices.length].focus();
      }}
      className={
        "fixed top-16 max-h-[75dvh] max-w-[calc(100vw-24px)] rounded-md border bg-popover text-popover-foreground shadow-popover backdrop:bg-black/50 " +
        (title === "Search" ? "mx-auto w-lg" : "mr-3 ml-auto w-72")
      }
    >
      <div className="p-2">
        <div className="flex items-center justify-between px-3 pb-2">
          <h2 className="font-medium">{title}</h2>
          <button className={control} aria-label="Close" onClick={close}>
            <X size={16} />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

// A form belongs to the page that has the current inputs and confirmation.
// Search moves focus there. Only explicitly registered commands run directly.
function pageControls() {
  const controls = document.querySelectorAll<HTMLElement>(
    "main button, main summary, aside[aria-label='Changed terms'] button",
  );
  return Array.from(controls).flatMap(control => {
    if (control.closest("[hidden], [inert], [aria-hidden=true], [aria-disabled=true]") ||
        control.matches(":disabled") || control.checkVisibility?.({ visibilityProperty: true }) === false) return [];
    const label = (control.getAttribute("aria-label") || control.textContent || "").trim().replace(/\s+/g, " ");
    const context = control.closest("section[aria-label]")?.getAttribute("aria-label");
    if (!label) return [];
    return [{ label: context ? label + " · " + context : label, run: () => control.focus() }];
  });
}

function Palette({ pages, signedIn, close, account }: {
  pages: Destination[]; signedIn: boolean; close: () => void; account: () => void;
}) {
  const [controls, setControls] = useState(pageControls);
  useEffect(() => {
    // Keep the open palette in step with streamed pages and changed offers.
    // Observe the content only, so typing in Search never reindexes a page.
    const update = () => setControls(pageControls());
    const changes = new MutationObserver(update);
    for (const root of document.querySelectorAll("[data-lab-content]")) {
      changes.observe(root, {
        childList: true, subtree: true, characterData: true,
        attributeFilter: ["hidden", "disabled", "aria-disabled", "aria-hidden", "aria-label", "open", "inert", "class"],
      });
    }
    window.addEventListener("resize", update);
    return () => {
      changes.disconnect();
      window.removeEventListener("resize", update);
    };
  }, []);
  const actions = useActions();
  const [query, setQuery] = useState("");
  const [records, setRecords] = useState<Destination[] | undefined>(signedIn ? undefined : []);
  useEffect(() => {
    if (signedIn) void lookUp().then(setRecords, () => setRecords([]));
  }, [signedIn]);
  const matching = (p: { label: string }) => p.label.toLowerCase().includes(query.trim().toLowerCase());
  const matches = [...pages, ...(records ?? [])].filter(matching);
  // A Fleet row and its open panel can offer the same command.
  const registered = new Map(actions.map(a => [a.label, a]));
  const offered = [
    ...registered.values(),
    ...controls.filter(c => !registered.has(c.label)),
    ...(signedIn ? [{ label: "Sign out", run: account }] : []),
  ].filter(matching);
  return (
    <>
      <input
        type="search"
        aria-label="Find a page or record"
        placeholder="Find a page or record"
        className="mb-2 w-full rounded-md border border-rule-essential bg-surface-inset px-3 py-2 text-ui"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter")
            event.currentTarget.closest("dialog")?.querySelector<HTMLElement>("a,[data-command]")?.click();
        }}
      />
      {matches.map(({ label, href }) => (
        <Link className={item} key={href} href={href}>
          {label}
        </Link>
      ))}
      {offered.map(({ label, run }, index) => (
        <button
          key={label + index}
          data-command=""
          className={item + " w-full text-left"}
          onClick={() => {
            flushSync(close);
            run();
          }}
        >
          {label}
        </button>
      ))}
      {!records ? (
        <p className="p-3">Looking up records…</p>
      ) : (
        !matches.length && !offered.length && <p className="p-3">No matches</p>
      )}
    </>
  );
}
