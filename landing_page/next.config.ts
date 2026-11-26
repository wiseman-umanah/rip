import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Cloudflare serves the site as plain static files from `out/` (no server needed).
  output: "export",
  // No image server on a static host; the images in src/assets are already WebP and sized.
  images: { unoptimized: true },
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
