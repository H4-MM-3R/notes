import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    testTimeout: 20_000, // password hashing is slow on purpose, more so next to the browser tests
    include: ["test/unit/**/*.test.ts"],
    env: { TZ: "Asia/Kolkata" },
  },
});
