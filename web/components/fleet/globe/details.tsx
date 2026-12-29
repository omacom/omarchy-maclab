import { currentJob, phaseName, phaseOf } from "@/lib/fleet/activity";
import { ArrowRight, ChevronLeft, ChevronRight, Clock3, X } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { restartMac } from "@/app/(lab)/fleet/place";
import { endLease, takeLease } from "@/app/(lab)/fleet/actions";
import Link from "@/components/link";
import { type GlobeMac, type Host, leaseTime, modelOf } from "@/lib/fleet/globe";
import { Ask } from "../ask";
import { MacPicture } from "../picture";
import { FleetState } from "../state";
import { clamp } from "./motion";
import { DetailPortrait } from "./portrait";

export type Inspection = { names: string[]; name?: string; anchor: Element; flight?: boolean };

function Countdown({ mac }: { mac: GlobeMac }) {
  const [time, setTime] = useState(Date.now);
  useEffect(() => {
    const interval = setInterval(() => setTime(Date.now()), 1000);
    return () => clearInterval(interval);
  }, []);
  return (
    <span className="remaining" title={mac.until}>
      <Clock3 size={14} />
      {leaseTime(mac, time)}
    </span>
  );
}

type Props = {
  at?: number;
  inspection: Inspection;
  macs: GlobeMac[];
  people: Host[];
  pick: (name: string) => void;
  close: () => void;
};

export function Details({ at, inspection, macs, people, pick, close }: Props) {
  const panel = useRef<HTMLDivElement>(null);
  const title = useId();
  const { anchor, flight, names, name } = inspection;
  const choices = names.map((id) => macs.find((m) => m.name === id)).filter((m) => !!m);
  const index = Math.max(
    0,
    choices.findIndex((m) => m.name === name),
  );
  const mac = choices[index];
  // A live Health filter can remove the last choice mid-restart. Unblock
  // Mission Control too, so the camera follows the next visible event.
  useEffect(() => {
    if (!mac) close();
  }, [mac, close]);
  const borrower = people.find((person) => person.leases.includes(mac));
  const owner = people.find((person) => person.macs.includes(mac));

  useLayoutEffect(() => {
    const el = panel.current;
    if (!el) return;
    const stage = el.closest(".fleet-globe");
    if (!stage) return;
    const bounds = anchor.getBoundingClientRect();
    const x = bounds.left + bounds.width / 2;
    const y = bounds.top + bounds.height / 2;
    const position = () => {
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      const sidebar = stage.querySelector("aside")!.getBoundingClientRect();
      const map = stage.querySelector(".space")!.getBoundingClientRect();
      const dock = flight && innerWidth > 870;
      const gap = 26;
      const right = x + gap + w < innerWidth;
      const left = dock ? sidebar.left + (sidebar.width - w) / 2 : right ? x + gap : x - w - gap;
      const top = dock ? map.top + (map.height - h) / 2 : y - h / 2;
      const phone = innerWidth <= 560;
      el.style.left = (phone ? (innerWidth - w) / 2 : clamp(left, 12, innerWidth - w - 12)) + "px";
      el.style.top = (phone ? innerHeight - h - 14 : clamp(top, 12, innerHeight - h - 12)) + "px";
      el.style.transformOrigin = phone ? "bottom" : dock ? "center" : right ? "left" : "right";
    };
    el.showPopover();
    position();
    el.querySelector("button")?.focus({ preventScroll: true });
    const observer = new ResizeObserver(position);
    observer.observe(el);
    window.addEventListener("resize", position);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", position);
    };
  }, [anchor, flight]);

  useLayoutEffect(() => {
    const el = panel.current;
    if (!el) return;
    // Measure the inner content, animate only its parent. The existing
    // position observer then keeps the popover anchored throughout.
    const controls = el.querySelector<HTMLElement>(".os-controls")!;
    const region = controls.parentElement!;
    const fit = () => { region.style.height = controls.offsetHeight + "px"; };
    fit();
    const resize = new ResizeObserver(fit);
    resize.observe(controls);
    return () => resize.disconnect();
  }, [mac?.name]);

  if (!mac) return null;
  const restart = at === undefined ? mac.restart : undefined;
  const target = (mac.switching || restart?.target) === "macos" ? "macOS" : "Omarchy";
  const connection = mac.switching ? "restarting" : mac.macosSeen ? "macos" : mac.online ? "online" : "offline";
  const phase = phaseOf(mac);
  const job = currentJob(mac);
  return (
    <div
      className="mac-details"
      ref={panel}
      popover="auto"
      role="dialog"
      aria-labelledby={title}
      onToggle={(event) => {
        if (event.newState === "closed") {
          if (
            (inspection.anchor instanceof HTMLElement || inspection.anchor instanceof SVGElement) &&
            document.activeElement === document.body
          ) {
            inspection.anchor.focus({ preventScroll: true });
          }
          const el = event.currentTarget;
          const finish = () => {
            if (el.isConnected && !el.matches(":popover-open")) close();
          };
          Promise.allSettled(el.getAnimations().map((animation) => animation.finished)).then(finish);
        }
      }}
    >
      <div className="detail-heading">
        <span className={connection} role="status">
          <b key={connection}>
            {at !== undefined
              ? "Replay · " + new Date(at).toISOString().slice(0, 19).replace("T", " ") + " UTC"
              : mac.switching ? "Restarting into " + target
              : mac.macosSeen ? "macOS online"
              : mac.online === undefined
                ? "Status unknown"
                : mac.online
                  ? "Omarchy online"
                  : "Offline"}
          </b>
        </span>
        <button className="close-detail" aria-label="Close Mac details" onClick={() => panel.current?.hidePopover()}>
          <X size={16} />
        </button>
      </div>
      <div key={mac.name} className="detail-content">
        <div className="detail-model">
          <MacPicture picture={mac.picture} />
          <div>
            <h3 id={title}>{modelOf(mac)}</h3>
            <small>{mac.name}</small>
          </div>
        </div>
        {at === undefined && phase && (
          <div className="job-status" data-phase={phase} role="status">
            <span />
            {phaseName(phase)}
            {job && (
              <Link href={"/jobs/" + encodeURIComponent(job)}>
                Follow job <ArrowRight size={13} />
              </Link>
            )}
          </div>
        )}
        <dl>
          {at === undefined && (
            <>
              <dt>Usable memory</dt>
              <dd>{mac.memoryKiB ? (mac.memoryKiB / 1048576).toFixed(1) + " GiB" : "Not reported"}</dd>
            </>
          )}
          <dt>State</dt>
          <dd>
            <FleetState key={mac.stateClass} className="live-state" words={mac.state} cls={mac.stateClass} />
          </dd>
          <dt>{at === undefined ? "Current job" : "Job"}</dt>
          <dd>
            {job ? (
              <Link href={"/jobs/" + encodeURIComponent(job)}>{job}</Link>
            ) : mac.stateClass === "running" ? (
              "Running"
            ) : at !== undefined ? (
              "No record"
            ) : (
              "None"
            )}
          </dd>
        </dl>
        <div className="detail-route" data-leased={!!mac.borrower}>
          <div>
            {owner && <DetailPortrait host={owner} photo={mac.avatar} />}
            <small>{owner?.macHandle ? "Mac handle" : "Hosted by"}</small>
            <strong>{owner?.name ?? "Unknown"}</strong>
            <small>{mac.city?.city ?? "Unplaced"}</small>
          </div>
          {mac.borrower && (
            <>
              <ArrowRight size={17} aria-hidden />
              <div>
                {borrower && <DetailPortrait host={borrower} photo={owner === borrower ? mac.avatar : borrower.personalAvatar} />}
                <small>Leased by</small>
                <strong>@{mac.borrower}</strong>
                <small>{borrower?.city?.city ?? "Unplaced"}</small>
              </div>
              {at === undefined && <Countdown mac={mac} />}
            </>
          )}
        </div>
        <div className="os-region">
          <div className="os-controls">
            {at === undefined && (
              <>
                {(restart || mac.macosSeen || mac.switching) && (
                  <div className="os-track" data-os={connection} data-target={mac.switching} aria-hidden>
                    <span>Omarchy</span>
                    <i><b /></i>
                    <span>macOS</span>
                  </div>
                )}
                {mac.macosSeen && !mac.switching && (
                  <p title={new Date(mac.macosSeen).toISOString()}>
                    Last heartbeat at {new Date(mac.macosSeen).toISOString().slice(11, 19)} UTC. Omarchy jobs wait until this Mac returns.
                  </p>
                )}
                {mac.switching && <p>Waiting for {target} to check in…</p>}
                {mac.restartFailed && <p role="alert">Restart unconfirmed. Check the Mac before trying again.</p>}
                {restart && (
                  <Ask
                    key={restart.ticket}
                    label={"Restart into " + target}
                    name={"Restart " + mac.name + " into " + target}
                    sentence={`Restart ${mac.name} into ${target}? Unsaved work will be lost. ${target === "macOS" ? "This is a one-time boot. FileVault may require someone at the Mac." : "The Mac will restart from its default startup disk."}`}
                    go={"Restart into " + target}
                    risky
                    act={() => restartMac(mac.name, restart)}
                  />
                )}
              </>
            )}
          </div>
        </div>
        <div className="detail-actions">
          <Link href={"/macs/" + encodeURIComponent(mac.name)}>
            {at === undefined ? "Inspect Mac" : "Open live Mac"} <ArrowRight size={14} />
          </Link>
          {at === undefined && (
            <Ask
              label="Take a Lease"
              name={`Take a Lease on ${mac.name}`}
              primary
              gone={!mac.canLease || !!mac.switching}
              act={() => takeLease(mac.name, 0)}
              undo={() => endLease(mac.name)}
              says={mac.warning}
            />
          )}
        </div>
      </div>
      {choices.length > 1 && (
        <div className="detail-switch">
          <button aria-label="Previous Mac" onClick={() => pick(choices[(index + choices.length - 1) % choices.length].name)}>
            <ChevronLeft />
          </button>
          <span aria-live="polite">
            {index + 1} of {choices.length} Macs
          </span>
          <button aria-label="Next Mac" onClick={() => pick(choices[(index + 1) % choices.length].name)}>
            <ChevronRight />
          </button>
        </div>
      )}
    </div>
  );
}
