import { cloudflareTest } from "@cloudflare/vitest-pool-workers";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    onUnhandledError(error) {
      if (error.message === "Stream was cancelled.") {
        return false;
      }
    },
  },
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: {
        bindings: {
          BETTER_AUTH_SECRET: "test-secret-for-vitest-min-32-chars-123456",
          BETTER_AUTH_URL: "https://example.com",
        },
      },
    }),
  ],
});
