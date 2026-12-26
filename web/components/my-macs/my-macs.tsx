"use client";

import { ChipHeading, chipWords } from "@/components/chip-head";
import Link from "@/components/link";
import { byChip, chipIn } from "@/lib/chips";
import type { FormAnswer } from "@/lib/forms";
import { useLive } from "@/lib/live";
import { type CardActions, MacCard } from "./mac-card";
import { TermsChanged } from "./terms-changed";
import type { MyMacs, MyMacsData } from "./types";

export type MyMacsActions = CardActions & { acceptTerms: (sha256: string) => Promise<FormAnswer> };

const link = "text-link underline underline-offset-2 hover:text-link-hover";

function LendAnother({ mine }: { mine: MyMacs }) {
  if (!mine.leave)
    return (
      <Link href="/lend" className={link}>
        Lend a Mac
      </Link>
    );
  if (mine.at_cap)
    return (
      <p className="text-ui text-ink-body">
        You lend {mine.cap} Macs, which is your cap: {mine.lends} of {mine.cap}. One has to Leave first, or a Maintainer
        raises your cap.
      </p>
    );
  return (
    <p className="flex items-baseline gap-3 text-ui">
      <Link href="/lend#lend" className={link}>
        {mine.cards?.length ? "Lend another Mac" : "Lend a Mac"}
      </Link>
      <span className="text-caption text-muted-foreground">
        {mine.lends} of {mine.cap ? mine.cap : "no cap"}
      </span>
    </p>
  );
}

// My Macs: the Macs a person lends, a card each, and those that left. labd
// gives only the person's own; the page shows what it is given.
export function MyMacsView({ data, actions }: { data: MyMacsData; actions: MyMacsActions }) {
  useLive();
  const { mine, hands } = data;
  // A Notice links to /my-macs#mac-<name>: a Mac that left keeps that place
  // unless a Mac enrolled under its name since has it.
  const placed = new Set((mine.cards ?? []).map((c) => c.name));
  const anchor = (name: string) => {
    if (placed.has(name)) return undefined;
    placed.add(name);
    return `mac-${name}`;
  };
  return (
    <div className="grid gap-6">
      <div className="grid gap-1">
        <h1 className="text-page-title font-medium tracking-heading">My Macs</h1>
        <p className="text-ui text-ink-secondary">The Macs you lend. Nobody else&apos;s are shown to you.</p>
      </div>
      {mine.terms ? <TermsChanged terms={mine.terms} accept={actions.acceptTerms} /> : null}
      <LendAnother mine={mine} />
      {mine.cards?.length ? (
        byChip(mine.cards, (card) => chipIn(card.configuration)).map(([chip, cards]) => (
          <section key={chip} aria-label={chipWords(chip)} className="grid gap-3 not-first:mt-4">
            <ChipHeading chip={chip} as="h2" />
            {cards.map((card) => (
              <MacCard key={card.device_id} card={card} compare={hands[card.name] ?? ""} actions={actions} />
            ))}
          </section>
        ))
      ) : (
        <p className="text-ui text-muted-foreground">You lend no Mac.</p>
      )}
      {mine.left?.length ? (
        <section id="left-the-lab" aria-labelledby="left-the-lab-title" className="lab-panel grid gap-3">
          <h2 id="left-the-lab-title" className="text-panel font-medium tracking-heading">
            Left the lab
          </h2>
          <ul className="grid gap-1 text-ui">
            {mine.left.map((m, i) => (
              <li key={`${m.name}-${i}`} id={anchor(m.name)}>
                <span className="text-muted-foreground">{m.when}</span> <span className="font-mono text-id">{m.name}</span>:{" "}
                {m.who}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
