// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test, vi } from "vitest";
import { button, check, passesAxe, press, refreshed, render, text, type } from "@/test/render";
import { MyMacsView, type MyMacsActions } from "./my-macs";
import type { MyMacsData } from "./types";

const fixture = (name: string): MyMacsData =>
  JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "test", "fixtures", "my-macs", `${name}.json`), "utf8"));

// labd, as the card's forms find it: what takes something away asks twice.
function labd(): MyMacsActions & { calls: unknown[][] } {
  const calls: unknown[][] = [];
  return {
    calls,
    act: vi.fn(async (mac, a) => {
      calls.push(["act", mac, a]);
      const body = "body" in a ? (a.body as { confirm?: boolean }) : {};
      if (["pause", "limit", "leave", "delete-report"].includes(a.act) && !body.confirm)
        return { confirm: `labd's sentence for ${a.act} of ${mac}` };
      return { done: true };
    }),
    setUpMacOS: vi.fn(async (mac) => {
      calls.push(["macos", mac]);
      return { line: "the-one-time-line", expires: "2026-12-19 22:00 UTC" };
    }),
    done: vi.fn(async (compare) => {
      calls.push(["done", compare]);
      return { done: true };
    }),
    acceptTerms: vi.fn(async (sha256: string) => {
      calls.push(["accept-terms", sha256]);
      return { done: true };
    }),
  };
}

const card = (name: string) => {
  const found = document.getElementById(`mac-${name}`);
  if (!found) throw new Error(`no card for ${name}`);
  return found;
};

describe("a Volunteer's own Macs", () => {
  test("are a card each for the Macs labd gives, and no other", async () => {
    render(<MyMacsView data={fixture("volunteer")} actions={labd()} />);
    const cards = [...document.querySelectorAll("section[id^=mac-]")].map((c) => c.id);
    expect(cards).toEqual(["mac-spare-pro", "mac-study-air"]);
    expect([...document.querySelectorAll("section[aria-label^=M]")].map((s) => s.getAttribute("aria-label"))).toEqual(["M1", "M2"]);
    expect(text(card("study-air"))).toContain("@ravi");
    expect(text(card("study-air"))).toContain("until 2026-12-19 02:00 UTC");
    expect(text(card("spare-pro"))).toContain("spare-pro did not come back from a test kernel");
    expect(text()).toContain("old-mini");
    await passesAxe();
  });

  test("a refused Notice topic is explained on that Mac alone", () => {
    const data = fixture("volunteer");
    data.mine.cards![0].topic_refused = "the address is private";
    render(<MyMacsView data={data} actions={labd()} />);
    const warning = card("study-air").querySelector('[role="alert"]');
    expect(warning?.textContent).toContain("Your own topic is refused: the address is private");
    expect(warning?.textContent).toContain("Its Notices are dropped until the Mac reports a topic at a public https address");
    expect(text(card("spare-pro"))).not.toContain("Your own topic is refused");
  });

  test("each control names its own Mac to labd", async () => {
    const lab = labd();
    render(<MyMacsView data={fixture("volunteer")} actions={lab} />);
    await press(button("Resume", card("spare-pro")));
    expect(lab.calls).toEqual([["act", "spare-pro", { act: "resume" }]]);
    expect(refreshed).toHaveBeenCalled();
  });

  test("Leave says what it ends before it is pressed, then asks twice", async () => {
    const lab = labd();
    render(<MyMacsView data={fixture("volunteer")} actions={lab} />);
    const study = card("study-air");
    expect(text(study)).toContain(
      "Leave: study-air leaves the lab now, any job on it stops, and the lab is removed from it when it next reaches the lab",
    );
    await press(button("Leave", study));
    expect(lab.calls).toEqual([["act", "study-air", { act: "leave", body: { device_id: "enr-study" } }]]);
    expect(text(study)).toContain("labd's sentence for leave of study-air");
    await passesAxe();
    expect(refreshed).not.toHaveBeenCalled();

    await press(button("labd's sentence for leave of study-air", study));
    expect(lab.calls[1]).toEqual(["act", "study-air", { act: "leave", body: { device_id: "enr-study", confirm: true } }]);
    expect(refreshed).toHaveBeenCalled();
  });

  test("a second press is not needed to leave it as it is", async () => {
    const lab = labd();
    render(<MyMacsView data={fixture("volunteer")} actions={lab} />);
    const study = card("study-air");
    await press(button("Limit to Qualification", study));
    await press(button("Leave it as it is", study));
    expect(lab.calls).toHaveLength(1);
    expect(text(study)).not.toContain("labd's sentence for limit");
  });

  test("Pause, Limit, their undoing and the window say what they do to the Mac before they are pressed", () => {
    render(<MyMacsView data={fixture("volunteer")} actions={labd()} />);
    const study = text(card("study-air"));
    expect(study).toMatch(/Pause.*takes nothing from the lab, any job on it stops, and its Lease ends/);
    expect(study).toMatch(/Limit to Qualification.*any job on study-air stops, and its Lease ends/);
    expect(study).toContain("takes effect at its next check-in");
    const spare = text(card("spare-pro"));
    expect(spare).toMatch(/Resume.*takes jobs again in its Availability window/);
    expect(spare).toMatch(/Remove limit.*the Access level set at the Mac holds again/);
  });

  test("Pause until a time sends that time, as the Mac's own clock reads", async () => {
    const lab = labd();
    render(<MyMacsView data={fixture("volunteer")} actions={lab} />);
    const study = card("study-air");
    await type(study.querySelector<HTMLInputElement>("input[name=until]")!, "2026-12-20T07:00");
    await press(button("Pause", study));
    expect(lab.calls[0]).toEqual(["act", "study-air", { act: "pause", body: { until: "2026-12-20T07:00" } }]);
    await press(button("labd's sentence for pause of study-air", study));
    expect(lab.calls[1]).toEqual(["act", "study-air", { act: "pause", body: { until: "2026-12-20T07:00", confirm: true } }]);
  });

  test("a Pause confirms the time it was asked for, whatever the field says since", async () => {
    const lab = labd();
    render(<MyMacsView data={fixture("volunteer")} actions={lab} />);
    const study = card("study-air");
    const until = study.querySelector<HTMLInputElement>("input[name=until]")!;
    await type(until, "2026-12-20T07:00");
    await press(button("Pause", study));
    await type(until, "2027-01-01T07:00");
    await press(button("labd's sentence for pause of study-air", study));
    expect(lab.calls[1]).toEqual(["act", "study-air", { act: "pause", body: { until: "2026-12-20T07:00", confirm: true } }]);
  });

  test("the Availability window is saved as labd's editor takes it", async () => {
    const lab = labd();
    render(<MyMacsView data={fixture("volunteer")} actions={lab} />);
    const study = card("study-air");
    await check(study.querySelector<HTMLInputElement>("input[value=sat]")!);
    await type(study.querySelector<HTMLInputElement>("input[name=from]")!, "20:00");
    await press(button("Save", study));
    expect(lab.calls).toEqual([
      ["act", "study-air", { act: "window", body: { mode: "custom", day: ["mon", "tue", "wed", "thu", "fri", "sat"], from: "20:00", to: "07:00" } }],
    ]);
  });

  test("a refusal is said in labd's words, and nothing is fetched again", async () => {
    const lab = labd();
    lab.act = vi.fn(async () => ({ refused: "spare-pro has left the lab." }));
    render(<MyMacsView data={fixture("volunteer")} actions={lab} />);
    await press(button("Remove limit", card("spare-pro")));
    expect(card("spare-pro").querySelector("[role=alert]")?.textContent).toBe("spare-pro has left the lab.");
    expect(refreshed).not.toHaveBeenCalled();
  });

  test("a report the lab published is deleted after a second press", async () => {
    const lab = labd();
    render(<MyMacsView data={fixture("volunteer")} actions={lab} />);
    const reports = card("study-air").querySelector<HTMLElement>("[data-part=reports]")!;
    expect(text(reports)).toContain("Hidden by a Maintainer");
    await press(button("Delete report r-7f3a21", reports));
    await press(button("labd's sentence for delete-report of study-air", reports));
    expect(lab.calls).toEqual([
      ["act", "study-air", { act: "delete-report", report: "r-7f3a21", body: {} }],
      ["act", "study-air", { act: "delete-report", report: "r-7f3a21", body: { confirm: true } }],
    ]);
  });

  test("Set up macOS shows the runner's line once, with its steps", async () => {
    const lab = labd();
    render(<MyMacsView data={fixture("volunteer")} actions={lab} />);
    const study = card("study-air");
    expect(text(study)).not.toContain("the-one-time-line");
    await press(button("Set up macOS", study));
    expect(lab.calls).toEqual([["macos", "study-air"]]);
    expect(text(study)).toContain("the-one-time-line");
    expect(text(study)).toContain("This is the only time the lab shows it");
    expect(text(study)).toContain("sudo ./install.sh");
    await passesAxe();
    // Not fetched again: a new page would not have the line.
    expect(refreshed).not.toHaveBeenCalled();
    await press(button("I have copied it", study));
    expect(text(study)).not.toContain("the-one-time-line");
  });

  test("a page saved for browser history leaves the macOS set-up line behind", async () => {
    render(<MyMacsView data={fixture("volunteer")} actions={labd()} />);
    await press(button("Set up macOS", card("study-air")));
    expect(text()).toContain("the-one-time-line");
    const { act } = await import("react");
    await act(async () => { window.dispatchEvent(new Event("pagehide")); });
    expect(text()).not.toContain("the-one-time-line");
  });

  test("the at-the-Mac macOS run is started from the Mac whose run waits", async () => {
    const lab = labd();
    render(<MyMacsView data={fixture("volunteer")} actions={lab} />);
    expect(text(card("study-air"))).not.toContain("I am at the Mac");
    await press(button("I am at the Mac", card("spare-pro")));
    expect(lab.calls).toEqual([["act", "spare-pro", { act: "at-mac" }]]);
  });

  test("Done is offered where labd says a Compare waits for a person, and nowhere else", async () => {
    const lab = labd();
    render(<MyMacsView data={fixture("volunteer")} actions={lab} />);
    expect(card("spare-pro").textContent).not.toContain("Done");
    await press(button("Done", card("study-air")));
    expect(lab.calls).toEqual([["done", "1044"]]);
  });

  test("the commands only the Mac can give are labd's, word for word", () => {
    render(<MyMacsView data={fixture("volunteer")} actions={labd()} />);
    const data = fixture("volunteer");
    const codes = [...card("study-air").querySelectorAll("[data-part=commands] code")].map((c) => c.textContent);
    expect(codes).toEqual(data.mine.cards![0].commands!.map((c) => c.line));
    expect(codes).toContain("sudo lab-agent access full");
    expect(text(card("spare-pro"))).toContain("sudo lab-agent update");
  });
});

describe("changed terms", () => {
  test("say the Macs are held until they are accepted, and Accept is one press for all", async () => {
    const lab = labd();
    render(<MyMacsView data={fixture("terms")} actions={lab} />);
    const banner = document.getElementById("terms-changed")!;
    expect(text(banner)).toContain("The terms are now those of 2026-12-15");
    expect(text(banner)).toContain("Your Macs take nothing from the lab until you accept them: no job, no Lease");
    expect(banner.querySelector("a[href='/terms']")).not.toBeNull();
    await press(button("Accept", banner));
    expect(lab.calls).toEqual([["accept-terms", fixture("terms").mine.terms!.sha256]]);
    expect(refreshed).toHaveBeenCalled();
    await passesAxe();
  });
});

describe("a person with no Mac lent now", () => {
  test("whose Macs left, and who has no role, still sees them", async () => {
    render(<MyMacsView data={fixture("left-only")} actions={labd()} />);
    expect(text()).toContain("You lend no Mac.");
    expect(text()).toContain("old-mini");
    expect(text()).toContain("its enrollment ended when you were Blocked");
    expect(text()).toContain("garage-air");
    // A Notice's link finds a Mac that left by its name.
    expect(document.getElementById("mac-old-mini")?.tagName).toBe("LI");
    expect(document.querySelector("a[href='/lend']")).not.toBeNull();
    await passesAxe();
  });

  test("who lent nothing is told how to lend", async () => {
    render(<MyMacsView data={fixture("empty")} actions={labd()} />);
    expect(text()).toContain("You lend no Mac.");
    expect(text()).toContain("0 of 5");
    expect(document.getElementById("left-the-lab")).toBeNull();
    await passesAxe();
  });

  test("at their cap is told so", async () => {
    const at = fixture("volunteer");
    at.mine = { ...at.mine, at_cap: true, lends: 5 };
    render(<MyMacsView data={at} actions={labd()} />);
    expect(text()).toContain("You lend 5 Macs, which is your cap");
    await passesAxe();
  });
});
