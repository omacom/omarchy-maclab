import { labAddress } from "@/lib/docs/address";

// The home page's data: lab's install line. labd serves its script at
// /install/lab on the Lab address, and gives this same line where it tells
// `lab` to install or update (internal/server/labcli.go).
export type Home = { install: string };

export const installLine = (address: string) => `curl -fsSL ${new URL("install/lab", address)} | bash`;

export async function load(): Promise<Home> {
  return { install: installLine(labAddress) };
}
