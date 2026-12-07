import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { NextConfig } from "next";

const dataTraceExcludes = ["./data/**/*"];
if (process.platform === "win32" && existsSync("data")) {
  // Next.js 15's trace matcher also needs literal paths on Windows.
  for (const entry of readdirSync("data", { encoding: "utf8", recursive: true })) {
    dataTraceExcludes.push(join("data", entry));
  }
}

const nextConfig: NextConfig = {
  output: "standalone",
  outputFileTracingExcludes: {
    "/**": dataTraceExcludes,
  },
  serverExternalPackages: ["@libsql/client"],
  images: {
    unoptimized: true,
  },
  async headers() {
    return [{
      source: "/(.*)",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "SAMEORIGIN" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
      ],
    }];
  },
};

export default nextConfig;
