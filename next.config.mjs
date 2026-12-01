/** @type {import('next').NextConfig} */
const nextConfig = {
  // Native module: load it from node_modules instead of bundling it.
  serverExternalPackages: ["better-sqlite3"],
  devIndicators: false,
  // Do not write an AGENTS.md into the repo on `next dev`.
  agentRules: false,
};

export default nextConfig;
