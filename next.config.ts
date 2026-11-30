import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // HiGHS ships a WASM binary loaded from node_modules at runtime.
  serverExternalPackages: ["highs"],
  // The solver loads highs.wasm by path at runtime; make sure it ships with the API functions.
  outputFileTracingIncludes: {
    "/api/**/*": ["./node_modules/highs/build/**/*"],
  },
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
