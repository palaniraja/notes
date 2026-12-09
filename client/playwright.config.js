import { defineConfig } from "@playwright/test";
import { fileURLToPath } from "node:url";
process.env.PLAYWRIGHT_BROWSERS_PATH = fileURLToPath(
  new URL("./.browsers", import.meta.url),
);
export default defineConfig({
  testDir: "./browser",
  use: { baseURL: "http://127.0.0.1:8082", browserName: "chromium" },
  webServer: [
    {
      command: "node build.mjs --serve",
      env: { PORT: "8082" },
      port: 8082,
      reuseExistingServer: false,
    },
    {
      command:
        "go -C ../server run . -data ../client/test-results/sync-data -listen 127.0.0.1:8091 -origins http://127.0.0.1:8082",
      port: 8091,
      reuseExistingServer: false,
      env: { STICKY_TOKEN: "browser-test-token-with-at-least-32-characters" },
    },
  ],
  workers: 1,
});
