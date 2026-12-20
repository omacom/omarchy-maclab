import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test, vi } from "vitest";
import { installLine, load } from "@/app/(lab)/data";
import { HomeShown } from "@/components/home/home";
import { axeViolations, render } from "@/test/static-render";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

// The home page, for anyone: what the lab is, and lab's install line.

const server = join(import.meta.dirname, "..", "..", "..", "internal", "server");
const go = (file: string) => readFileSync(join(server, file), "utf8");

describe("the home page", () => {
  test("gives the install line labd serves at the Lab address", async () => {
    // labd's line: "curl -fsSL " + the Lab address + "/install/lab | bash" (labcli.go),
    // its script served at /install/lab (install_line.go).
    expect(go("labcli.go")).toContain('return "curl -fsSL " + s.publicBase(r) + "/install/lab | bash"');
    const address = /defaultLabBaseURL = "([^"]+)"/.exec(go("install_line.go"))?.[1];
    expect(address).toBe("https://lab.omarchy-mac.org");
    expect((await load()).install).toBe(`curl -fsSL ${address}/install/lab | bash`);
    expect(installLine("https://lab.test/")).toBe("curl -fsSL https://lab.test/install/lab | bash");
  });

  test("says what the lab is and shows the line to copy", async () => {
    const { document, text } = render(<HomeShown home={await load()} />);
    expect(document.querySelector("h1")?.textContent).toBe("Omarchy Mac Lab");
    expect(text).toContain("What works on each Apple Silicon Mac under Omarchy, tested on real machines.");
    expect(document.querySelector("pre code")?.textContent).toBe("$ curl -fsSL https://lab.omarchy-mac.org/install/lab | bash");
    expect(document.querySelector("button[aria-label='Copy the install command']")).not.toBeNull();
    expect(text).toContain("Test machines only");
    expect(text).toContain("Every upload comes with a deletion link that removes it for good.");
  });

  test("passes axe", async () => {
    expect(await axeViolations(render(<HomeShown home={await load()} />).window)).toEqual([]);
  });
});
