import { defineConfig, devices } from "@playwright/test";
const host = "http://127.0.0.1:4197";
export default defineConfig({
  testDir: "./tests/guard",
  workers: 1,
  timeout: 45000,
  use: { baseURL: host + "/ar.photo/", serviceWorkers: "block" },
  projects: [
    { name: "chromium", use: devices["Desktop Chrome"] },
    { name: "webkit", use: devices["iPhone 14"] },
  ],
  webServer: {
    command:
      "VITE_SUPABASE_URL=" +
      host +
      " VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_isolated_guard_fixture VITE_ENABLE_DEMO_MODE=false VITE_AUTH_GUARD_ENABLED=true VITE_AUTH_EMAIL_ENABLED=true npm run build && npm run preview -- --port 4197 --strictPort",
    url: host + "/ar.photo/",
    timeout: 120000,
  },
});
