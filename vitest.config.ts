import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  define: {
    "import.meta.env.VITE_SUPABASE_URL": JSON.stringify(""),
    "import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY": JSON.stringify(""),
    "import.meta.env.VITE_ENABLE_DEMO_MODE": JSON.stringify("true"),
  },
  test: {
    environment: "jsdom",
    environmentOptions: {
      jsdom: {
        url: "http://localhost/",
      },
    },
    exclude: [
      "tests/e2e/**",
      "tests/albums/**",
      "tests/postcard-buyer/**",
      "tests/configuration/**",
      "tests/recovery/**",
      "tests/guard/**",
      "ios/**",
      "node_modules/**",
      "dist/**",
    ],
    setupFiles: ["./src/test/setup.ts"],
    coverage: {
      reporter: ["text", "html"],
    },
  },
});
