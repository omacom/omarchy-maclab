import Link from "@/components/link";
import type { ReactNode } from "react";
import type { PeopleAct, PeopleView as View } from "@/app/(lab)/people/data";
import { Ask, type Reply } from "@/components/ask-twice";
import { LabPage, Quiet, Record, t, Tag } from "@/components/lab-page";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { PersonOpened, PersonShown } from "@/lib/shapes";
import { cn } from "@/lib/utils";
import { MarkHandle } from "./mark-handle";

export type PeopleSend = (action: PeopleAct, confirm: boolean, value: string) => Promise<Reply>;

// The chips, in the order of the interface's table: what each calls its kind
// in ?kind=, and the kind labd names a row with.
export const kinds = [
  { id: "admin", label: "Admin", kind: "Admin" },
  { id: "maintainer", label: "Maintainer", kind: "Maintainer" },
  { id: "m-team", label: "M team", kind: "M team" },
  { id: "external", label: "External volunteer", kind: "External volunteer" },
  { id: "none", label: "No role", kind: "no role" },
  { id: "blocked", label: "Blocked", kind: "Blocked" },
] as const;

// Admin and Maintainer each have a colour of their own, beside their word.
const kindColour: Record<string, string> = {
  Admin: "text-brand",
  Maintainer: "text-link",
  "M team": "text-chart-1",
  "External volunteer": "text-chart-4",
  Blocked: "text-destructive",
};

function address(kind: string | undefined, open: number | undefined) {
  const q = new URLSearchParams();
  if (kind) q.set("kind", kind);
  if (open !== undefined) q.set("open", String(open));
  const s = q.toString();
  return s ? `/people?${s}` : "/people";
}

function Names({ names }: { names: string[] | null }) {
  if (!names?.length) return <Quiet>0</Quiet>;
  return (
    <>
      {names.length} <Quiet>{names.join(", ")}</Quiet>
    </>
  );
}

const who = (p: PersonShown) => (p.handle ? `@${p.handle}` : `account ${p.account_id}`);

// People, for Maintainers: the requests waiting, everyone the lab knows with
// their kind, one person opened in place, and the record of who did what.
export function PeopleView({ view, kind, send }: { view: View; kind?: string; send: PeopleSend }) {
  const { people, open } = view;
  const admin = view.me.role === "Admin";
  const all = people.people ?? [];
  const chosen = kinds.find((k) => k.id === kind);
  const rows = all.filter((p) => !chosen || p.kind === chosen.kind || p.account_id === open?.account_id);
  const requests = people.requests ?? [];
  const forgets = people.forgets ?? [];

  return (
    <LabPage
      title="People"
      subtitle={`Everyone the lab knows. ${admin ? "As Admin you also add and remove Maintainers." : "Only an Admin adds or removes a Maintainer."}`}
    >
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="grid min-w-0 grid-cols-1 gap-4">
          <Card>
            <CardHeader>
              <CardTitle>Requests{requests.length ? ` (${requests.length})` : ""}</CardTitle>
            </CardHeader>
            <ul className="mt-4 grid gap-4">
              {forgets.map((f) => (
                <li key={`forget-${f.account_id}`} id={`forget-${f.account_id}`} className="grid gap-2">
                  <p>
                    <span className="font-medium">@{f.handle}</span> asks to be forgotten{" "}
                    <Quiet>
                      {f.asked}, to be carried out by {f.by}
                    </Quiet>
                  </p>
                  {f.sentence ? (
                    <Ask label="Forget" danger send={send.bind(null, { kind: "forget", id: f.account_id, handle: f.handle })} />
                  ) : (
                    <Quiet>{f.why}</Quiet>
                  )}
                </li>
              ))}
              {requests.map((q) => (
                <li key={`request-${q.account_id}`} id={`request-${q.account_id}`} className="grid gap-2">
                  <p>
                    <span className="font-medium">@{q.handle}</span> asks to lend a {q.model} <Quiet>{q.asked}</Quiet>
                  </p>
                  {q.note && <p className="text-ink-body">Note: {q.note}</p>}
                  {q.contact && <p className="text-ink-body">Contact: {q.contact}</p>}
                  <div className="flex flex-wrap items-start gap-4">
                    <Ask
                      label="Approve"
                      sentence={`Approve @${q.handle}'s Request to lend: they may lend from now on`}
                      send={send.bind(null, { kind: "approve", id: q.account_id, handle: q.handle })}
                    />
                    <Ask
                      label="Decline"
                      sentence={`Decline @${q.handle}'s Request to lend`}
                      valued={`Decline @${q.handle}'s Request to lend: {value}`}
                      field={{ label: "Reason (optional)", placeholder: "reason (optional, one line)", maxLength: 200 }}
                      send={send.bind(null, { kind: "decline", id: q.account_id, handle: q.handle })}
                    />
                  </div>
                </li>
              ))}
            </ul>
            {requests.length > 0 && (
              <p className="mt-4 text-caption text-muted-foreground">
                Approval is of the person: it stands when their last Mac leaves. The lab sends them nothing; &ldquo;Lend a
                Mac&rdquo; shows your answer, and a reason you type.
              </p>
            )}
            {!requests.length && !forgets.length && <p className="text-muted-foreground">No request is waiting.</p>}
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>People ({rows.length})</CardTitle>
            </CardHeader>
            <nav aria-label="Kinds of people" className="mt-4 flex flex-wrap gap-2">
              {[{ id: undefined, label: "All", count: all.length }, ...kinds.map((k) => ({ ...k, count: all.filter((p) => p.kind === k.kind).length }))].map(
                (c) => (
                  <Link
                    key={c.label}
                    href={address(c.id, undefined)}
                    aria-current={c.id === chosen?.id ? "page" : undefined}
                    className={cn(
                      "inline-flex h-8 items-center gap-1 rounded-md border border-input px-3 text-caption hover:bg-accent",
                      c.id === chosen?.id && "bg-surface-selected text-ink-primary",
                    )}
                  >
                    {c.label} <span className="font-mono text-data text-muted-foreground">{c.count}</span>
                  </Link>
                ),
              )}
            </nav>
            <div tabIndex={0} className={cn(t.scroll, "mt-4")}>
              {rows.length ? (
                <table className={t.table}>
                  <thead>
                    <tr>
                      <th className={t.head}>Person</th>
                      <th className={t.head}>Kind</th>
                      <th className={t.head}>Their Macs</th>
                      <th className={t.head}>Leases held</th>
                      <th className={t.head}>Signed in for Verified runs</th>
                      <th className={t.head}>Last seen</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((p) => {
                      const isOpen = open?.account_id === p.account_id;
                      return [
                        <tr key={p.account_id} id={`person-${p.account_id}`} className={cn(t.row, isOpen && "bg-surface-raised")}>
                          <td className={cn(t.cell, "whitespace-nowrap")}>
                            <Link
                              href={address(chosen?.id, isOpen ? undefined : p.account_id)}
                              aria-expanded={isOpen}
                              className="font-medium hover:text-link"
                            >
                              <span aria-hidden="true">{isOpen ? "▾" : "▸"}</span> {who(p)}
                            </Link>
                            {!p.handle && <Quiet> forgotten, kept as Blocked</Quiet>}
                            {p.you && <Tag className="ml-2 text-brand">you</Tag>}
                            {p.twin && (
                              <Quiet className="ml-2" >
                                <span title="Two accounts go by this handle here: one was renamed and has not signed in since">
                                  account {p.account_id}
                                </span>
                              </Quiet>
                            )}
                          </td>
                          <td className={t.cell}>
                            <Tag className={kindColour[p.kind] ?? "text-muted-foreground"}>{p.kind}</Tag>
                          </td>
                          <td className={t.cell}>
                            <Names names={p.macs} />
                            {p.leave_no_mac && <Quiet> has leave to lend, no Mac yet</Quiet>}
                          </td>
                          <td className={t.cell}>
                            <Names names={p.leases} />
                          </td>
                          <td className={t.cell}>
                            {p.signed_in ? (
                              <>
                                {p.signed_in}
                                {!p.counted && <Quiet> not counted</Quiet>}
                              </>
                            ) : (
                              <Quiet>0</Quiet>
                            )}
                          </td>
                          <td className={cn(t.cell, "whitespace-nowrap", p.last_seen === "not signed in yet" && "text-muted-foreground")}>
                            {p.last_seen}
                          </td>
                        </tr>,
                        isOpen && open && (
                          <tr key={`${p.account_id}-open`} id={`person-${p.account_id}-open`} className="bg-surface-raised">
                            <td colSpan={6} className="px-3 pb-5">
                              <Person person={open} send={send} />
                            </td>
                          </tr>
                        ),
                      ];
                    })}
                  </tbody>
                </table>
              ) : (
                <p className="text-muted-foreground">Nobody of this kind.</p>
              )}
            </div>
            <MarkHandle send={send} />
            <p className="mt-2 text-caption text-muted-foreground">
              The lab asks GitHub whose handle it is and keeps the account, so a rename changes nothing. An Invite gives
              leave to lend from the first sign-in.
            </p>
          </Card>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Record</CardTitle>
            <CardDescription>Who did what, newest first.</CardDescription>
          </CardHeader>
          <div className="mt-4">
            <Record lines={people.record} />
          </div>
        </Card>
      </div>
    </LabPage>
  );
}

function Block({ title, children, wide }: { title: string; children: ReactNode; wide?: boolean }) {
  return (
    <section className={cn("grid content-start gap-2", wide && "md:col-span-2 xl:col-span-3")}>
      <h3 className="text-caption font-medium text-ink-secondary">{title}</h3>
      {children}
    </section>
  );
}

const quiet = "text-caption text-muted-foreground";

// A person's row opened: what the lab keeps of them, and each action the
// viewer may take on them, as labd says.
function Person({ person: p, send }: { person: PersonOpened; send: PeopleSend }) {
  const me = { id: p.account_id, handle: p.handle };
  const blocked = p.kind === "Blocked";
  return (
    <div className="grid gap-6 pt-3 md:grid-cols-2 xl:grid-cols-3">
      <Block title="Role">
        {p.you && <p className={quiet}>This is you.</p>}
        {blocked ? (
          <p className={quiet}>Blocked: no mark, no role and no Invite until someone unblocks.</p>
        ) : p.kind === "Admin" ? (
          <p className={quiet}>Admins are named in the server&apos;s configuration, not here.</p>
        ) : p.kind === "Maintainer" ? (
          p.may_remove_maintainer ? (
            <Ask label="Remove Maintainer" danger send={send.bind(null, { kind: "maintainer-remove", ...me })} />
          ) : (
            <p className={quiet}>Only an Admin removes a Maintainer.</p>
          )
        ) : p.kind === "M team" ? (
          <>
            {p.may_make_maintainer ? (
              <Ask
                label="Make Maintainer"
                sentence={`Make @${p.handle} a Maintainer`}
                send={send.bind(null, { kind: "maintainer", ...me })}
              />
            ) : (
              <p className={quiet}>Only an Admin makes a Maintainer.</p>
            )}
            {p.leaves_team && <Ask label="Remove from M team" danger send={send.bind(null, { kind: "m-team-remove", ...me })} />}
            <p className={quiet}>
              Removing ends their Leases at once. Earlier runs stay Verified runs; later ones are Community runs. Macs they
              lend stay enrolled.
            </p>
          </>
        ) : (
          <>
            {p.may_mark_team && <Ask label="Mark as M team" sentence={`Mark @${p.handle} as M team`} send={send.bind(null, { kind: "m-team", ...me })} />}
            <p className={quiet}>
              For members of the Omarchy M team Signal group. Nothing syncs with the group.{p.lend && " Has leave to lend."}
            </p>
          </>
        )}
      </Block>

      <Block title="Their Macs">
        {p.enrollments?.length ? (
          <ul className="grid gap-2">
            {p.enrollments.map(({ name: mac, device_id }) => (
              <li key={device_id} className="grid gap-1">
                <span className="font-mono text-id">{mac}</span>
                <Ask label="End enrollment" danger send={send.bind(null, { kind: "end-enrollment", ...me, mac, device_id })} />
              </li>
            ))}
          </ul>
        ) : (
          <p className={quiet}>Lends no Mac.</p>
        )}
        {p.join_command && <p className={quiet}>An unused Join command for {p.join_command} counts as one.</p>}
        {blocked ? null : p.may_raise_cap ? (
          <>
            <p>
              Cap: {p.lends} of {p.cap}
            </p>
            <Ask
              label="Raise cap"
              valued={`Raise @${p.handle}'s cap to {value} Macs`}
              field={{ label: "Cap, in Macs", placeholder: String(p.cap), maxLength: 2, numeric: true, required: true }}
              send={send.bind(null, { kind: "cap", ...me })}
            />
          </>
        ) : (
          <p className={quiet}>A Maintainer has no cap.</p>
        )}
      </Block>

      <Block title="Leases held">
        {p.leases?.length ? (
          <ul className="grid gap-2">
            {p.leases.map((mac) => (
              <li key={mac} className="grid gap-1">
                <span className="font-mono text-id">{mac}</span>
                <Ask
                  label="End Lease"
                  danger
                  field={{ label: "Why (optional)", placeholder: "why (optional)", maxLength: 200 }}
                  send={send.bind(null, { kind: "end-lease", ...me, mac })}
                />
              </li>
            ))}
          </ul>
        ) : (
          <p className={quiet}>Holds no Lease.</p>
        )}
        {p.lease_record?.length ? <Record lines={p.lease_record} /> : null}
      </Block>

      <Block title="Signed in for Verified runs">
        {p.macs_signed_in?.length ? (
          <>
            {!p.counted && (
              <p className={quiet}>
                These are not counted: @{p.handle} is not on the M team, so the Macs&apos; runs are Community runs.
              </p>
            )}
            <ul className="grid gap-2">
              {p.macs_signed_in.map((m) => (
                <li key={m.id} className="grid gap-1">
                  <span>
                    {m.model || "a Mac with no report yet"}{" "}
                    <Quiet>
                      signed in {m.since}, {m.reports}
                    </Quiet>
                  </span>
                  <Ask label="Sign out" danger send={send.bind(null, { kind: "sign-out", ...me, signin: m.id })} />
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className={quiet}>No Mac signed in.</p>
        )}
      </Block>

      <Block title="Lab tokens">
        {blocked ? (
          <p className={quiet}>None works while Blocked, and none comes back.</p>
        ) : (
          <>
            {p.tokens?.length ? (
              <ul className="grid gap-2">
                {p.tokens.map((tk) => (
                  <li key={tk.id} className="grid gap-1">
                    <span>
                      {tk.name}{" "}
                      <Quiet>
                        {tk.expired
                          ? `expired ${tk.expires}`
                          : tk.last_used
                            ? `last used ${tk.last_used}${tk.address ? ` from ${tk.address}` : ""}`
                            : "never used"}
                      </Quiet>
                    </span>
                    <Ask
                      label="Revoke"
                      danger
                      send={send.bind(null, { kind: "revoke", ...me, token: tk.id, name: tk.name })}
                    />
                  </li>
                ))}
              </ul>
            ) : (
              <p className={quiet}>Has no Lab token.</p>
            )}
            {p.end_all ? (
              <Ask label="End all access" danger send={send.bind(null, { kind: "end-all", ...me })} />
            ) : (
              <p className={quiet}>Only an Admin uses &ldquo;End all access&rdquo; on a Maintainer.</p>
            )}
          </>
        )}
      </Block>

      <Block title="Block">
        {blocked ? (
          <>
            <p>
              Blocked {p.blocked_at}
              {p.blocked_by && ` by @${p.blocked_by}`}
              {p.blocked_reason && `: ${p.blocked_reason}`}
            </p>
            {p.may_unblock && <Ask label="Unblock" sentence={`Unblock ${p.handle ? `@${p.handle}` : `account ${p.account_id}`}: they may sign in again`} send={send.bind(null, { kind: "unblock", ...me })} />}
            <p className={quiet}>Unblock gives back sign-in and nothing else.</p>
          </>
        ) : p.may_block ? (
          <Ask
            label="Block"
            danger
            field={{ label: "Reason (optional)", placeholder: "reason (optional)", maxLength: 200 }}
            send={send.bind(null, { kind: "block", ...me })}
          />
        ) : p.kind === "Admin" ? (
          <p className={quiet}>An Admin cannot be Blocked.</p>
        ) : p.you ? (
          <p className={quiet}>Nobody blocks themselves.</p>
        ) : (
          <p className={quiet}>Only an Admin blocks a Maintainer.</p>
        )}
      </Block>

      <Block title="Forget">
        {p.forget ? (
          <>
            <Ask label="Forget" danger send={send.bind(null, { kind: "forget", ...me })} />
            <p className={quiet}>On their request, on their own page or by mail, within 30 days. It cannot be undone.</p>
          </>
        ) : (
          <p className={quiet}>{p.forget_why}</p>
        )}
      </Block>

      <Block title="Record" wide>
        <Record lines={p.record} />
      </Block>
    </div>
  );
}
