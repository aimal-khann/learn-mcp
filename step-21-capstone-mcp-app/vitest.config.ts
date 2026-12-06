import fs from "node:fs";
import path from "node:path";
import { cloudflareTest } from "@cloudflare/vitest-pool-workers";
import { defineConfig } from "vitest/config";

const devVarsPath = path.resolve(import.meta.dirname, ".dev.vars");
if (fs.existsSync(devVarsPath)) {
  for (const line of fs.readFileSync(devVarsPath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    const rawVal = trimmed.slice(eq + 1).trim();
    const val = rawVal.replace(/^"(.*)"$/, "$1");
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

export default defineConfig({
  test: {
    testTimeout: 120000,
    hookTimeout: 120000,
    onUnhandledError(error) {
      if (error.message === "Stream was cancelled.") {
        return false;
      }
    },
  },
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
      remoteBindings: false,
      miniflare: {
        bindings: {
          BETTER_AUTH_SECRET: "test-secret-for-vitest-min-32-chars-123456",
          BETTER_AUTH_URL: "https://example.com",
        },
      },
    }),
  ],
});
