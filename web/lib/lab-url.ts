// The Lab address as this process serves it: https://lab.omarchy-mac.org,
// unless LAB_WEB_URL names a loopback address, where a test serves the web
// to a browser on this machine. Nothing else is taken: a write's origin, the
// sign-in's callback and the session's cookie are all judged against it.

const lab = "https://lab.omarchy-mac.org";

// An address on this machine alone: a loopback address, or a name under
// .localhost, which browsers send to loopback themselves.
function onThisMachine(url: URL): boolean {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  return (
    url.protocol === "http:" &&
    (host === "localhost" || host.endsWith(".localhost") || host === "::1" || /^127(\.\d{1,3}){3}$/.test(host))
  );
}

export function labURL(): URL {
  const asked = process.env.LAB_WEB_URL;
  if (!asked) return new URL(lab);
  let url: URL;
  try {
    url = new URL(asked);
  } catch {
    throw new Error("LAB_WEB_URL is no address");
  }
  if (url.origin !== lab && !onThisMachine(url)) {
    throw new Error("LAB_WEB_URL names the Lab address or a loopback one, and nothing else");
  }
  return new URL(url.origin);
}
