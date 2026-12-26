import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  timeout: 90_000,
  use: {
    baseURL: "http://127.0.0.1:5173",
    viewport: { width: 1280, height: 800 },
    trace: "off",
  },
  webServer: [
    {
      command: "pnpm --filter @twiggy/api dev",
      url: "http://127.0.0.1:3000/health/live",
      reuseExistingServer: true,
      timeout: 120_000,
    },
    {
      command: "pnpm --filter @twiggy/web dev",
      url: "http://127.0.0.1:5173",
      reuseExistingServer: true,
      timeout: 120_000,
    },
  ],
});
