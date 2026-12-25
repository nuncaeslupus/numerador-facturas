import { defineConfig } from "@playwright/test";

// Runs against the real build (`npm run build` first): the Content-Security-Policy only exists there.
const url = "http://localhost:4173/numerador-facturas/";

export default defineConfig({
  testDir: "e2e",
  forbidOnly: !!process.env.CI,
  use: { baseURL: url, locale: "es-ES" },
  webServer: {
    command: "npm run preview -- --port 4173 --strictPort",
    url,
    reuseExistingServer: !process.env.CI,
  },
});
