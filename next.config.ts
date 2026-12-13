import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    // CSV本体の上限(3MB)＋multipartの余白。Vercelのリクエスト上限4.5MB未満に収める。
    serverActions: { bodySizeLimit: "3500kb" },
  },
  turbopack: {
    root: __dirname,
    rules: {
      "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" },
    },
  },
};

export default nextConfig;
