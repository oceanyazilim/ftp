import path from "node:path";
import type { NextConfig } from "next";

const config: NextConfig = {
  output: "standalone",
  outputFileTracingRoot: path.resolve(__dirname, "../.."),
  // Node 22+ selects module-sync exports that Next 15 can omit from standalone.
  outputFileTracingIncludes: {
    "/*": [
      "../../node_modules/async-function/require.mjs",
      "../../node_modules/generator-function/require.mjs",
    ],
  },
  poweredByHeader: false,
  reactStrictMode: true,
  transpilePackages: [
    "@ocean/shared", "@ocean/database", "@ocean/security", "@ocean/auth", "@ocean/metadata", "@ocean/validation", "@ocean/storage",
    "@ocean/excel", "@ocean/partner-adapters", "@ocean/partner-zvonko-digital", "@ocean/delivery", "@ocean/services",
  ],
  serverExternalPackages: ["ssh2", "sharp", "@node-rs/argon2", "@prisma/client", ".prisma/client", "exceljs", "bullmq", "ioredis", "yauzl", "cpu-features"],
  experimental: { serverActions: { bodySizeLimit: "2mb" } },
  images: { unoptimized: true },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "same-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
          { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
          { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
        ],
      },
    ];
  },
};

export default config;
