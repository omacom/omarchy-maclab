import { hasLabd, missingRecord, viewerAhead } from "@/lib/labd/ahead";
import { callLabd } from "@/lib/labd/client";

export const connected = ["/performance", "/builds", "/candidates", "/boot", "/releases"];

// A loading boundary must not commit a 200 for a record labd hides.
// Leave sign-in, expired sessions and failures to the page.
export async function missing(path: string, query: URLSearchParams, from: Headers) {
  if (!hasLabd()) return true;
  let parts: string[];
  try {
    parts = path.split("/").slice(1).map(decodeURIComponent);
  } catch {
    return true;
  }
  if (parts.some((part) => !part || part === "." || part === ".." || part.includes("/"))) return true;
  const [area, id, detail] = parts;
  const viewer = await viewerAhead(from);
  const perf = { set: query.getAll("set").at(-1) ?? "", volunteers: query.getAll("volunteers").at(-1) };
  const read = () => {
    switch (area) {
      case "performance":
        return id && detail
          ? callLabd(viewer, "GET /api/performance/{board}/{cores}", { params: { board: id, cores: detail }, query: perf }, from)
          : callLabd(viewer, "GET /api/performance", { query: perf }, from);
      case "builds":
        if (id === "sets") return detail
          ? callLabd(viewer, "GET /api/sets/{name}", { params: { name: detail } }, from)
          : callLabd(viewer, "GET /api/sets", {}, from);
        return id ? callLabd(viewer, "GET /api/builds/{id}", { params: { id } }, from)
          : callLabd(viewer, "GET /api/builds", { query: { limit: "1" } }, from);
      case "candidates":
        return id ? callLabd(viewer, "GET /api/candidates/{set}", { params: { set: id } }, from)
          : callLabd(viewer, "GET /api/candidates", {}, from);
      case "releases": return callLabd(viewer, "GET /api/releases", {}, from);
      default: return callLabd(viewer, "GET /api/boot", {}, from);
    }
  };
  return missingRecord(await read());
}
