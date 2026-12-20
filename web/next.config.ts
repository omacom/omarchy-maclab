import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The path the web is served under belongs to a build: /next for the pages
  // served there, nothing for the web at the root. server.mjs serves a build
  // as it was made.
  basePath: process.env.LAB_WEB_BASE_PATH || "",
  // The same path, for an address Next does not write itself: a plain link
  // or a form that works without script (lib/base-path.ts).
  env: { LAB_WEB_BASE_PATH: process.env.LAB_WEB_BASE_PATH || "" },
  poweredByHeader: false,
  // Next would write blocks of its own into an AGENTS.md here, and its upgrade
  // reminder can stop a build. Neither: the lockfile says which Next this is.
  agentRules: false,
  experimental: { agentUpgrade: false, globalNotFound: true },
  turbopack: {
    rules: {
      "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" },
    },
  },
};

export default nextConfig;
