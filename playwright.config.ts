import { defineConfig, devices } from "@playwright/test";
import { URL } from "./test/e2e/server";

export default defineConfig({
  testDir: "test/e2e",
  fullyParallel: true,
  workers: 5,
  timeout: 12_000,
  expect: { timeout: 4000 },
  use: {
    actionTimeout: 3000,
    baseURL: URL,
    locale: "en-GB",
    timezoneId: "Asia/Kolkata", // ahead of UTC, so UTC-derived dates would show up as wrong
    permissions: ["clipboard-read", "clipboard-write"],
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], locale: "en-GB" }, testIgnore: "perf.spec.ts" },
    { name: "mobile", use: { ...devices["Pixel 7"], locale: "en-GB" }, testMatch: "layout.spec.ts" },
    { name: "perf", use: { ...devices["Desktop Chrome"], locale: "en-GB" }, testMatch: "perf.spec.ts" },
  ],
  // Not `webServer`: its port probe hangs where unused ports drop connections (WSL).
  globalSetup: "./test/e2e/server.ts",
});
