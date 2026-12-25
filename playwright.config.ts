import { defineConfig, devices } from "@playwright/test";

/**
 * Browser tests. Every /api route is mocked, so they make no Sarvam or
 * Supabase calls. Uses the installed Chrome (no browser download) with a
 * fake microphone. Run `bun run build` first.
 */
const PORT = 3123;

export default defineConfig({
  testDir: "e2e",
  // Chrome's fake microphone is unreliable when several browsers open it at
  // once (recordings fail to start under contention), so specs run one at a time.
  // Serial: 60/60 passes over 3 repeats; 4 workers: about 1 in 6 mic starts lost.
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    channel: "chrome",
    permissions: ["microphone"],
    launchOptions: {
      args: [
        "--use-fake-device-for-media-stream",
        "--use-fake-ui-for-media-stream",
        "--autoplay-policy=no-user-gesture-required",
      ],
    },
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], channel: "chrome" } },
    {
      name: "mobile",
      use: { ...devices["Pixel 7"], channel: "chrome" },
    },
  ],
  webServer: {
    command: `bun run start -p ${PORT}`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
    timeout: 60_000,
    // Empty Sarvam and Supabase settings: nothing can reach a real service.
    env: { SARVAM_API_KEY: "", SUPABASE_URL: "", SUPABASE_SECRET_KEY: "", SESSION_SECRET: "" },
  },
});
