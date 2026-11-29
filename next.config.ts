import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // HiGHS ships a WASM binary loaded from node_modules at runtime.
  serverExternalPackages: ["highs"],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
