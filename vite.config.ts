import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { include: ["test/unit/**/*.test.ts"], env: { TZ: "Asia/Kolkata" } },
});
