"use client";

import { useRefresh } from "@/lib/live";
import { useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, useState } from "react";
import { Act } from "@/components/act";
import { ChipRow } from "@/components/chip-head";
import { byChip, chipIn } from "@/lib/chips";
import { useOnce } from "@/lib/people/use-once";
import { CopyButton } from "@/components/docs/copy-button";
import { TermsChanged } from "@/components/my-macs/terms-changed";
import { Button } from "@/components/ui/button";
import { type FormAnswer, type FormRefused, refused } from "@/lib/forms";
import { useLive } from "@/lib/live";
import type { AccountData, TokenMade } from "./types";

export type AccountActions = {
  makeToken: (name: string, period: string) => Promise<TokenMade | FormRefused>;
  renewToken: (id: number) => Promise<FormAnswer>;
  revokeToken: (id: number, confirm: boolean) => Promise<FormAnswer>;
  signMacOut: (id: number, confirm: boolean) => Promise<FormAnswer>;
  endSession: (id: string, confirm: boolean) => Promise<FormAnswer>;
  signOutEverywhere: (confirm: boolean) => Promise<FormAnswer>;
  endAllAccess: (confirm: boolean) => Promise<FormAnswer>;
  forget: (confirm: boolean) => Promise<FormAnswer>;
  acceptTerms: (sha256: string) => Promise<FormAnswer>;
};

const th = "pr-4 text-left font-normal";
const field = "h-8 rounded-md border border-input bg-transparent px-2 text-ui";

function Panel({ id, title, children }: { id: string; title: ReactNode; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="lab-panel grid gap-4">
      <h2 id={`${id}-title`} className="text-panel font-medium tracking-heading">
        {title}
      </h2>
      {children}
    </section>
  );
}

// The Lab token just made, with its value: held in this page alone, gone once
// put away or the page is left. labd never gives it again.
function TokenShown({ made, putAway }: { made: TokenMade; putAway: () => void }) {
  return (
    <section
      id="token-made"
      aria-labelledby="token-made-title"
      className="grid gap-3 rounded-md border border-rule-warning bg-panel-warning p-5"
    >
      <h2 id="token-made-title" className="text-panel font-medium tracking-heading">
        Your new Lab token
      </h2>
      <p className="text-article">
        “{made.name}” {made.expires}. This is the only time the lab shows it: copy it now.
      </p>
      <div className="flex items-center gap-2 rounded-md border bg-panel-code p-2">
        <code className="min-w-0 flex-1 font-mono text-id wrap-anywhere whitespace-pre-wrap">{made.secret}</code>
        <CopyButton text={made.secret} />
      </div>
      <p className="text-caption text-ink-secondary">
        Give it to <code className="font-mono text-id">lab login</code> at its prompt. It acts as you, with what you may
        do at that moment.
      </p>
      <div>
        <Button variant="outline" onClick={putAway}>
          I have copied it
        </Button>
      </div>
    </section>
  );
}

// A person's own page: who they are to the lab, their Lab tokens, their
// browser sessions, the Macs signed in as them and the Forgotten request.
export function AccountView({
  data,
  actions,
  goHome,
}: {
  data: AccountData;
  actions: AccountActions;
  goHome?: () => void;
}) {
  useLive();
  const router = useRouter();
  const refresh = useRefresh();
  const home = goHome ?? (() => router.push("/"));
  const { account: a, sessions } = data;
  const [made, setMade] = useOnce<TokenMade>();
  const [name, setName] = useState("");
  const [period, setPeriod] = useState(a.periods?.find((p) => p.default)?.value ?? "");
  const [making, setMaking] = useState(false);
  const [refusal, setRefusal] = useState<string>();

  async function make(e: FormEvent) {
    e.preventDefault();
    setMaking(true);
    setRefusal(undefined);
    try {
      const answer = await actions.makeToken(name, period);
      if (refused(answer)) setRefusal(answer.refused);
      else {
        setMade(answer);
        setName("");
        refresh();
      }
    } catch {
      setRefusal("The lab's web could not send that: nothing has changed.");
    } finally {
      setMaking(false);
    }
  }

  return (
    <div className="grid gap-6">
      <h1 className="text-page-title font-medium tracking-heading">@{a.handle}</h1>
      {a.terms ? <TermsChanged terms={a.terms} accept={actions.acceptTerms} /> : null}

      <Panel id="you" title="You">
        <dl className="grid gap-2 text-ui">
          {[
            ["GitHub", `@${a.handle}`],
            ["Kind", a.kind],
            ["Allows", a.allows],
          ].map(([term, value]) => (
            <div key={term} className="grid gap-1 sm:grid-cols-[8rem_1fr] sm:gap-4">
              <dt className="text-caption text-ink-secondary">{term}</dt>
              <dd className="text-ink-body">{value}</dd>
            </div>
          ))}
        </dl>
      </Panel>

      {made ? <TokenShown made={made} putAway={() => setMade(undefined)} /> : null}

      <Panel
        id="tokens"
        title={
          <>
            Lab tokens <span className="font-mono text-id text-muted-foreground">{a.count} of {a.cap}</span>
          </>
        }
      >
        <p className="text-caption text-ink-secondary">
          A Lab token is how <code className="font-mono text-id">lab</code>, <code className="font-mono text-id">lab mcp</code>{" "}
          and your agents act as you. Each use moves its date out; one left unused past its period stops working until
          you renew it.
        </p>
        {a.tokens?.length ? (
          <div tabIndex={0} className="overflow-x-auto">
            <table className="w-full text-ui">
              <thead>
                <tr className="h-10 border-b border-rule-grid text-caption text-ink-secondary">
                  <th scope="col" className={th}>Name</th>
                  <th scope="col" className={th}>Made</th>
                  <th scope="col" className={th}>Expires</th>
                  <th scope="col" className={th}>Last used</th>
                  <th scope="col" className={th}><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {a.tokens.map((t) => (
                  <tr key={t.id} className="border-b border-rule-grid align-top">
                    <td className="py-2 pr-4">{t.name}</td>
                    <td className="py-2 pr-4 whitespace-nowrap">{t.made}</td>
                    <td className="py-2 pr-4">
                      {t.never ? "never" : t.expired ? <span className="text-result-failed">expired {t.expires}</span> : t.expires}{" "}
                      <span className="text-muted-foreground">({t.period})</span>
                    </td>
                    <td className="py-2 pr-4">
                      {t.last_used ? `${t.last_used}${t.address ? ` from ${t.address}` : ""}` : <span className="text-muted-foreground">never used</span>}
                    </td>
                    <td className="py-2">
                      <div className="grid gap-2">
                        {t.expired ? <Act label="Renew" name={`Renew ${t.name}`} run={() => actions.renewToken(t.id)} /> : null}
                        <Act label="Revoke" name={`Revoke ${t.name}`} variant="destructive" run={(c) => actions.revokeToken(t.id, c)} />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-ui text-muted-foreground">You have no Lab token.</p>
        )}
        {a.count < a.cap ? (
          <form onSubmit={make} className="flex flex-wrap items-end gap-3">
            <label className="grid gap-1 text-caption text-ink-secondary">
              Name
              <input
                name="name"
                required
                maxLength={64}
                placeholder="laptop"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className={field}
              />
            </label>
            <label className="grid gap-1 text-caption text-ink-secondary">
              Lasts
              <select name="period" value={period} onChange={(e) => setPeriod(e.target.value)} className={field}>
                {a.periods?.map((p) => (
                  <option key={p.value} value={p.value}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>
            <Button type="submit" disabled={making}>
              Make a Lab token
            </Button>
            {refusal ? (
              <p role="alert" className="basis-full text-caption text-destructive">
                {refusal}
              </p>
            ) : null}
          </form>
        ) : (
          <p className="text-ui text-ink-body">
            You have {a.cap} Lab tokens, which is the most a person has. Revoke one to make another.
          </p>
        )}
      </Panel>

      <Panel id="sessions" title="Browser sessions">
        <ul className="grid gap-3">
          {sessions.map((s) => (
            <li key={s.id} id={`session-${s.id}`} className="grid gap-2 border-t border-rule-grid pt-3 text-ui">
              <span>
                {s.here ? <span className="font-medium">This browser</span> : "Another browser"}{" "}
                <span className="text-muted-foreground">
                  signed in {s.began}, last used {s.last_used}
                </span>
              </span>
              <Act
                label="End session"
                says={s.here ? "this browser is signed out now." : "that browser is signed out at its next request."}
                run={(c) => actions.endSession(s.id, c)}
                onDone={s.here ? home : undefined}
              />
            </li>
          ))}
        </ul>
        <div className="grid gap-3 border-t border-rule-grid pt-3">
          <Act
            label="Sign out everywhere"
            says="every browser session of yours ends, this one too. Your Lab tokens go on working."
            run={(c) => actions.signOutEverywhere(c)}
            onDone={home}
          />
          <Act
            label="End all access"
            variant="destructive"
            says={`${a.end_all}. You can sign in again.`}
            run={(c) => actions.endAllAccess(c)}
            onDone={home}
          />
        </div>
      </Panel>

      <Panel id="macs" title="Macs signed in as you">
        <p className="text-caption text-ink-secondary">
          A lab Mac signs in with <code className="font-mono text-id">lab sign-in &lt;mac&gt;</code> on your own computer,
          any other Mac with <code className="font-mono text-id">lab test --sign-in</code> at the Mac.{" "}
          {a.counted
            ? "While you are on the Omarchy M team, its runs are published as Verified runs."
            : "Its runs are published as Community runs: Verified runs come from Macs of the Omarchy M team."}{" "}
          Signing a Mac out changes no report it already sent.
        </p>
        {a.macs?.length ? (
          <div tabIndex={0} className="overflow-x-auto">
            <table className="w-full text-ui">
              <thead>
                <tr className="h-10 border-b border-rule-grid text-caption text-ink-secondary">
                  <th scope="col" className={th}>Mac</th>
                  <th scope="col" className={th}>Signed in</th>
                  <th scope="col" className={th}>Reports</th>
                  <th scope="col" className={th}><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              {byChip(a.macs, (m) => chipIn(m.model)).map(([chip, macs]) => (
                <tbody key={chip}>
                  <ChipRow chip={chip} columns={4} />
                  {macs.map((m) => (
                    <tr key={m.id} className="border-b border-rule-grid align-top">
                      <td className="py-2 pr-4">{m.model || <span className="text-muted-foreground">no report yet</span>}</td>
                      <td className="py-2 pr-4 whitespace-nowrap">{m.since}</td>
                      <td className="py-2 pr-4">{m.reports}</td>
                      <td className="py-2">
                        <Act
                          label="Sign out"
                          name={`Sign out ${m.model || `the Mac signed in ${m.since}`}`}
                          run={(c) => actions.signMacOut(m.id, c)}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              ))}
            </table>
          </div>
        ) : (
          <p className="text-ui text-muted-foreground">No Mac is signed in as you.</p>
        )}
      </Panel>

      <Panel id="forget" title="Ask to be forgotten">
        {a.forget_asked ? (
          <p className="text-ui">
            You asked to be forgotten on {a.forget_asked}. A Maintainer carries it out by {a.forget_by}.
          </p>
        ) : (
          <Act
            label="Ask to be forgotten"
            variant="destructive"
            says="A Maintainer erases what the lab keeps of you within 30 days; it cannot be undone. Your record, sessions, Lab tokens, Leases and Mac sign-ins go, and your Macs leave the lab; your reports stay without your name."
            run={(c) => actions.forget(c)}
          />
        )}
      </Panel>
    </div>
  );
}
