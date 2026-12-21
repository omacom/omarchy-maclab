import { connected, read } from "@/lib/people/labd";
import { labAddress } from "@/lib/docs/address";

// The home page's data: lab's install line. labd serves its script at
// /install/lab on the Lab address, and gives this same line where it tells
// `lab` to install or update (internal/server/labcli.go).
export type Home = { install: string };

export const installLine = (address: string) => `curl -fsSL ${new URL("install/lab", address)} | bash`;

export async function load(): Promise<Home> {
  if (connected()) {
    const home = await read("/", "GET /api/home", {});
    if ("data" in home && home.data.InstallURL) return { install: `curl -fsSL ${home.data.InstallURL} | bash` };
  }
  return { install: installLine(labAddress) };
}
