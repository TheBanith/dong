import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Required for the Docker standalone image (plan §2, task T0.2).
  output: "standalone",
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
