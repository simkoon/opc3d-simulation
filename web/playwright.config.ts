import { defineConfig, devices } from "@playwright/test";

const externalBaseUrl = process.env.E2E_BASE_URL;
const basePath = process.env.E2E_BASE_PATH ?? "/";

export default defineConfig({
  testDir: "e2e",
  reporter: "line",
  use: {
    baseURL: externalBaseUrl ?? `http://localhost:4173${basePath}`,
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  // E2E_BASE_URL이 있으면 이미 떠 있는 서버(배포 링크)를 대상으로 하므로 서버를 띄우지 않는다.
  webServer: externalBaseUrl
    ? undefined
    : {
        command: "npm run preview",
        url: `http://localhost:4173${basePath}`,
        reuseExistingServer: true,
        timeout: 60_000,
      },
});
