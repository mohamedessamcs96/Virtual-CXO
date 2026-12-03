import type { NextConfig } from "next";
import { BACKEND_URL } from "./src/lib/backend-url";

const nextConfig: NextConfig = {
  // Self-contained server bundle for the Docker image (deploy/), runs with `node server.js`.
  output: "standalone",
  // The backend is Django (backend/). Every /api/* request is proxied to it, so the browser,
  // cookies and pages see one origin.
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${BACKEND_URL}/api/:path*` }];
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
