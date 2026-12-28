"use client";

import Link from "@/components/link";
import { type ReactNode, useRef, useState } from "react";
import { GlobeSetting } from "@/components/fleet/globe/setting";
import { Act } from "@/components/act";
import { CopyButton } from "@/components/docs/copy-button";
import type { FormAnswer, FormRefused } from "@/lib/forms";
import { AvailabilityForm } from "./availability";
import { MacOSSetUp } from "./macos-setup";
import { MacState } from "./state";
import type { MacCard as Card, MacOSLine, MyMacAct, RecordShownLine } from "./types";

export type CardActions = {
  act: (mac: string, a: MyMacAct) => Promise<FormAnswer>;
  setUpMacOS: (mac: string) => Promise<MacOSLine | FormRefused>;
  done: (compare: string) => Promise<FormAnswer>;
};

const link = "text-link underline underline-offset-2 hover:text-link-hover";
const subhead = "text-ui font-medium text-ink-primary";

function Fact({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="grid gap-1 border-t border-rule-grid py-2 sm:grid-cols-[12rem_1fr] sm:gap-4">
      <dt className="text-caption text-ink-secondary">{term}</dt>
      <dd className="text-ui text-ink-body">{children}</dd>
    </div>
  );
}

const Quiet = ({ children }: { children: ReactNode }) => <span className="text-muted-foreground">{children}</span>;

function Lines({ mac, title, lines, none, all }: { mac: string; title: string; lines: RecordShownLine[] | null; none: string; all: string }) {
  return (
    <section className="grid gap-2" aria-label={`${title} of ${mac}`}>
      <h4 className={subhead}>{title}</h4>
      {lines?.length ? (
        <>
          <ol className="grid gap-1 rounded-md bg-panel-log p-3 font-mono text-data">
            {lines.map((l, i) => (
              <li key={i}>
                {l.when ? <span className="text-syntax-time">{l.when}</span> : null} {l.line}
              </li>
            ))}
          </ol>
          <Link href={all} className={`text-caption ${link}`}>
            All of it, on its page
          </Link>
        </>
      ) : (
        <p className="text-caption text-muted-foreground">{none}</p>
      )}
    </section>
  );
}

// One Mac its Volunteer lends: what holds now, its controls, the macOS set-up,
// its jobs, the reports the lab published from it and its records.
export function MacCard({ card, compare, actions }: { card: Card; compare: string; actions: CardActions }) {
  const [until, setUntil] = useState("");
  // The time a Pause was asked for at its first press: the second confirms that one.
  const pauseAsked = useRef("");
  const name = card.name;
  const page = `/macs/${encodeURIComponent(name)}`;
  const act = (a: MyMacAct) => actions.act(name, a);

  return (
    <section id={`mac-${name}`} aria-labelledby={`mac-${name}-title`} className="lab-panel grid gap-6">
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="grid gap-1">
          <h3 id={`mac-${name}-title`} className="font-mono text-section font-medium">
            {name}
          </h3>
          <p className="text-caption text-ink-secondary">{card.configuration}</p>
        </div>
        <nav aria-label={`${name}'s pages`} className="flex gap-3 text-caption">
          <Link href={page} className={link}>
            Its page
          </Link>
          <Link href={`${page}?tab=live`} className={link}>
            Live screen and logs
          </Link>
        </nav>
      </header>

      {card.hands ? (
        <div className="grid gap-2 rounded-md border border-rule-warning bg-panel-warning p-3 text-ui">
          <p>
            <span className="font-medium">{card.hands.title}</span>
            {card.hands.since ? <Quiet> since {card.hands.since}</Quiet> : null}
          </p>
          {card.hands.steps?.length ? (
            <ol className="grid list-decimal gap-1 pl-5">
              {card.hands.steps.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ol>
          ) : null}
          {card.hands.why ? <p>{card.hands.why}</p> : null}
          {card.hands.last_log ? (
            <p className="text-caption text-ink-secondary">
              The last line the lab had from it: <code className="font-mono text-id">{card.hands.last_log}</code>
            </p>
          ) : null}
        </div>
      ) : null}

      {compare ? (
        <div className="grid gap-2 rounded-md border border-rule-note bg-panel-note p-3 text-ui">
          <p>
            <span className="font-medium">
              Compare {compare} waits for a person at {name}
            </span>{" "}
            (attended checks, the lid, Touch ID; the candidate&apos;s speakers stay muted).
          </p>
          <Act label="Done" variant="default" says="when you are: the Compare goes on." run={() => actions.done(compare)} />
        </div>
      ) : null}

      {card.macos_wait ? (
        <div className="grid gap-2 rounded-md border border-rule-note bg-panel-note p-3 text-ui">
          <p>
            <span className="font-medium">The lab would like {name}&apos;s macOS result</span>, and waits for you at the
            Mac until {card.macos_wait}, else it is dropped.
          </p>
          <Act
            label="I am at the Mac"
            says="the lab then boots macOS once, and you type its password and log in. It comes back to Omarchy by itself."
            run={() => act({ act: "at-mac" })}
          />
        </div>
      ) : null}

      <dl>
        <Fact term="State">
          <MacState state={card.state} />
          {card.reason ? <Quiet> {card.reason}</Quiet> : null}
        </Fact>
        <Fact term="Lease">
          {card.holder ? (
            <>
              @{card.holder}
              {card.holder_kind ? <Quiet> {card.holder_kind}</Quiet> : null}{" "}
              <span className="whitespace-nowrap">until {card.until}</span>
            </>
          ) : (
            <Quiet>none</Quiet>
          )}
        </Fact>
        <Fact term="Availability window">
          {card.schedule ? (
            <>
              <span className="font-mono text-id">{card.schedule}</span>
              {card.zone ? <Quiet> ({card.zone})</Quiet> : null}
            </>
          ) : (
            <Quiet>none yet</Quiet>
          )}
          <br />
          {card.window}
          {card.pending ? (
            <>
              <br />
              <span className="font-mono text-id">{card.pending}</span> <Quiet>waits for the Mac to check in</Quiet>
            </>
          ) : null}
        </Fact>
        {card.globe ? (
          <Fact term="Fleet globe">
            <GlobeSetting name={name} edit={card.globe} lab={false} />
          </Fact>
        ) : null}
        <Fact term="Access level">{card.access_level}</Fact>
        <Fact term="Publishing">
          {card.publishing ? (
            <>
              on <Quiet>the lab may publish this Mac&apos;s reports</Quiet>
            </>
          ) : (
            <>
              off <Quiet>the lab publishes none of this Mac&apos;s reports</Quiet>
            </>
          )}
        </Fact>
        <Fact term="Performance runs">
          {card.performance ? (
            <>
              on <Quiet>the lab may use this Mac&apos;s window to measure Releases, at Access level Full and on AC power</Quiet>
            </>
          ) : (
            <>
              off <Quiet>the lab starts no Performance run here</Quiet>
            </>
          )}{" "}
          <Quiet>changed at the Mac</Quiet>
        </Fact>
        <Fact term="Installed runs">
          {card.eligible ? "Eligible" : (
            <>
              not Eligible <Quiet>its system cannot be captured first</Quiet>
            </>
          )}{" "}
          <Quiet>Installed runs are not offered on a Volunteer&apos;s Mac yet.</Quiet>
        </Fact>
        <Fact term="Notices">
          {card.topic ? (
            <span className="inline-flex items-center gap-1">
              <span className="font-mono text-id break-all">{card.topic}</span>
              <CopyButton text={card.topic} />
            </span>
          ) : (
            <Quiet>no topic</Quiet>
          )}{" "}
          <span className="whitespace-nowrap">job Notices {card.job_notices ? "on" : "off"}</span>
          {card.topic_refused ? (
            <span role="alert" className="block text-destructive">
              Your own topic is refused: {card.topic_refused}. Its Notices are dropped until the Mac reports a topic at
              a public https address.
            </span>
          ) : null}
        </Fact>
        <Fact term="macOS">
          {card.macos === "Unattended" ? (
            <>
              Unattended <Quiet>its macOS runs need nobody at the Mac</Quiet>
            </>
          ) : card.macos === "Attended" ? (
            <>
              Attended <Quiet>a macOS run waits for a person at the Mac to type its password</Quiet>
            </>
          ) : (
            <>
              not set up <Quiet>the lab takes no macOS result from it</Quiet>
            </>
          )}
        </Fact>
        <Fact term="lab-agent">
          {card.agent ? <span className="font-mono text-id">{card.agent}</span> : <Quiet>unknown</Quiet>}
          {card.lab_agent ? <Quiet> older than the lab&apos;s {card.lab_agent}</Quiet> : null}
          {card.lab_agent && card.update_line ? (
            <span className="flex items-center gap-1">
              Update it at the Mac: <code className="font-mono text-id">{card.update_line}</code>
              <CopyButton text={card.update_line} />
            </span>
          ) : null}
          {card.agent_change ? <Quiet> {card.agent_change}</Quiet> : null}
        </Fact>
      </dl>

      <section className="grid gap-4" aria-label={`What you do to ${name}`}>
        <h4 className={subhead}>Controls</h4>
        {card.paused_here ? (
          <Act label="Resume" says={`${name} takes jobs again in its Availability window.`} run={() => act({ act: "resume" })} />
        ) : (
          <div className="grid gap-2">
            <label className="inline-flex flex-wrap items-center gap-2 text-caption text-ink-secondary">
              Pause until
              <input
                type="datetime-local"
                name="until"
                value={until}
                onChange={(e) => setUntil(e.target.value)}
                className="h-8 rounded-md border border-input bg-transparent px-2 font-mono text-id text-ink-body"
              />
              <span>the Mac&apos;s own time{card.zone ? `, ${card.zone}` : ""}; empty until you Resume</span>
            </label>
            <Act
              label="Pause"
              says={`${name} takes nothing from the lab, any job on it stops, and its Lease ends.`}
              run={(confirm) => {
                if (!confirm) pauseAsked.current = until;
                const at = pauseAsked.current;
                return act({ act: "pause", body: { ...(at ? { until: at } : {}), ...(confirm ? { confirm } : {}) } });
              }}
            />
          </div>
        )}
        {card.limited ? (
          <Act
            label="Remove limit"
            says="the Access level set at the Mac holds again: at Full, the lab may also run commands and scripts as root and staged Mesa."
            run={() => act({ act: "remove-limit" })}
          />
        ) : (
          <Act
            label="Limit to Qualification"
            says={`any job on ${name} stops, and its Lease ends; until you remove the limit the lab runs only Qualification there: test kernels and its own tests, no root shell, no scripts of their own, no staged Mesa.`}
            run={(confirm) => act({ act: "limit", body: confirm ? { confirm } : {} })}
          />
        )}
        <Act
          label="Leave"
          variant="destructive"
          says={card.leave_sentence}
          run={(confirm) => act({ act: "leave", body: { device_id: card.device_id, ...(confirm ? { confirm } : {}) } })}
        />
      </section>

      {card.availability ? (
        <section className="grid gap-2" aria-label={`Availability window of ${name}`}>
          <h4 className={subhead}>Availability window</h4>
          <AvailabilityForm key={JSON.stringify(card.availability)} mac={name} editor={card.availability} save={(body) => act({ act: "window", body })} />
        </section>
      ) : null}

      <section className="grid gap-2" aria-label={`macOS set-up of ${name}`}>
        <h4 className={subhead}>macOS set-up</h4>
        <MacOSSetUp mac={name} setUp={() => actions.setUpMacOS(name)} />
      </section>

      <section className="grid gap-2" aria-label={`Jobs on ${name}`}>
        <h4 className={subhead}>Jobs</h4>
        {card.jobs?.length ? (
          <>
            <div tabIndex={0} className="overflow-x-auto">
              <table className="w-full text-ui">
                <thead>
                  <tr className="h-10 border-b border-rule-grid text-left text-caption text-ink-secondary">
                    <th scope="col" className="pr-4 font-normal">Job</th>
                    <th scope="col" className="pr-4 font-normal">What</th>
                    <th scope="col" className="pr-4 font-normal">Asked by</th>
                    <th scope="col" className="pr-4 font-normal">State</th>
                    <th scope="col" className="font-normal">When</th>
                  </tr>
                </thead>
                <tbody>
                  {card.jobs.map((j) => (
                    <tr key={j.id} className="h-10 border-b border-rule-grid">
                      <td className="pr-4 font-mono text-id">
                        <Link href={`/jobs/${encodeURIComponent(j.id)}`} className={link}>
                          {j.id}
                        </Link>
                      </td>
                      <td className="pr-4">{j.what}</td>
                      <td className="pr-4">{j.by ? `@${j.by}` : <Quiet>the lab</Quiet>}</td>
                      <td className="pr-4">{j.state}</td>
                      <td className="whitespace-nowrap text-muted-foreground">{j.when}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Link href={page} className={`text-caption ${link}`}>
              All of them, on its page
            </Link>
          </>
        ) : (
          <p className="text-caption text-muted-foreground">No job has run on it yet.</p>
        )}
      </section>

      <section className="grid gap-2" data-part="reports" aria-label={`Reports the lab published from ${name}`}>
        <h4 className={subhead}>Reports the lab published</h4>
        {card.reports?.length ? (
          <ul className="grid gap-3">
            {card.reports.map((r) => (
              <li key={r.id} className="grid gap-1">
                <span className="text-ui">
                  {r.hidden ? (
                    <>
                      report <span className="font-mono text-id">{r.id}</span> <Quiet>Hidden by a Maintainer</Quiet>
                    </>
                  ) : (
                    <Link href={`/results/reports/${encodeURIComponent(r.id)}`} className={link}>
                      report <span className="font-mono text-id">{r.id}</span>
                    </Link>
                  )}{" "}
                  <Quiet>
                    from job {r.job}, {r.when}
                  </Quiet>
                </span>
                <Act
                  label="Delete"
                  name={`Delete report ${r.id}`}
                  variant="destructive"
                  says="this report and its evidence, for good."
                  run={(confirm) => act({ act: "delete-report", report: r.id, body: confirm ? { confirm } : {} })}
                />
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-caption text-muted-foreground">The lab has published none from this Mac.</p>
        )}
      </section>

      <Lines mac={name} title="The Mac's record" lines={card.record} none="Nothing is recorded for this Mac yet." all={`${page}?tab=records`} />
      <Lines mac={name} title="Audit log" lines={card.audit} none="The Mac has sent no line of its Audit log." all={`${page}?tab=records`} />
      <Lines mac={name} title="Exec record" lines={card.exec} none="No lab exec is recorded for this Mac." all={`${page}?tab=records`} />

      <section className="grid gap-2" data-part="commands" aria-label={`Only at ${name}`}>
        <h4 className={subhead}>Only at the Mac</h4>
        <p className="text-caption text-ink-secondary">What the lab is given, it is given at the Mac. Each of these is typed there.</p>
        {card.commands?.length ? (
          <dl className="grid gap-2">
            {card.commands.map((c) => (
              <div key={c.line} className="grid gap-1 sm:grid-cols-[minmax(0,22rem)_1fr] sm:gap-4">
                <dt className="flex items-center gap-1">
                  <code className="min-w-0 font-mono text-id wrap-anywhere whitespace-pre-wrap">{c.line}</code>
                  <CopyButton text={c.line} />
                </dt>
                <dd className="text-caption text-ink-secondary">{c.what}</dd>
              </div>
            ))}
          </dl>
        ) : null}
      </section>
    </section>
  );
}
