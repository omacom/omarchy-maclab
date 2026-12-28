import type { NextConfig } from "next";

const nextConfig: NextConfig = {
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
