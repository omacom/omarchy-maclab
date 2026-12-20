// A stand-in for labd on a Unix socket, for the tests of the web's client and
// relay: it keeps every request it is sent and answers as a test tells it.

import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type IncomingHttpHeaders, type ServerResponse } from "node:http";
import { join } from "node:path";

export type Seen = { method: string; url: string; headers: IncomingHttpHeaders; body: string };

export type FakeLabd = {
  socket: string;
  seen: Seen[];
  answer: (fn: (seen: Seen, res: ServerResponse) => void) => void;
  stop: () => Promise<void>;
};

export async function fakeLabd(): Promise<FakeLabd> {
  const dir = mkdtempSync("/tmp/lab-fake-");
  const socket = join(dir, "labd.sock");
  const seen: Seen[] = [];
  let answer = (_: Seen, res: ServerResponse) => {
    res.setHeader("Content-Type", "application/json");
    res.end('{"looked":"","parts":[]}');
  };
  const server = createServer((req, res) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      const s = { method: req.method ?? "", url: req.url ?? "", headers: req.headers, body };
      seen.push(s);
      answer(s, res);
    });
  });
  await new Promise<void>((resolve) => server.listen(socket, resolve));
  return {
    socket,
    seen,
    answer: (fn) => (answer = fn),
    stop: async () => {
      await new Promise((resolve) => server.close(resolve));
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
