import path from "path";
import { defineConfig } from "vitest/config";
export default defineConfig({
  esbuild: {jsx: "automatic"},
  resolve: {alias: {"@": path.resolve(__dirname, "./src")}},
  test: {
    globals: true,
    reporters: ["default", "junit"],
    outputFile: { junit: "coverage/junit.xml" },
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
    globalSetup: ["./src/test/trace-setup.ts"],
    css: true,
    coverage: {
      provider: "istanbul",
      reportOnFailure: true,
      reporter: ["text-summary", "json", "html", "lcov"],
      include: ["src/**/*.{ts,tsx}"],
      exclude: [
        "node_modules/",
        "src/test/",
        "src/main.tsx",
        "**/*.d.ts",
        "**/*.config.*",
        "**/mockData",
        "**/*.test.{ts,tsx}",
        "**/*.spec.{ts,tsx}",
      ],
    },
  },
});
