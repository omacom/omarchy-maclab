import { expect, test } from "vitest";
import MyMacLink from "./page";

const asked = (name: string) => MyMacLink({ params: Promise.resolve({ name }) } as PageProps<"/my-macs/[name]">);

test("a Notice's link leads to the Mac's place on My Macs", async () => {
  await expect(asked("study-air")).rejects.toMatchObject({ digest: expect.stringContaining("/my-macs#mac-study-air") });
});

test("a link with no Mac's name in it is not found", async () => {
  await expect(asked("Not a name")).rejects.toMatchObject({ digest: expect.stringContaining("404") });
});
