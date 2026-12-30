import { defineConfig, devices } from "@playwright/test";

const externalBaseUrl = process.env.E2E_BASE_URL;
const basePath = process.env.E2E_BASE_PATH ?? "/";

export default defineConfig({
  testDir: "e2e",
  reporter: "line",
  use: {
    baseURL: externalBaseUrl ?? `http://localhost:4173${basePath}`,
    // 픽셀의 색을 세는 검사가 있다. 리눅스의 서브픽셀 글자는 가장자리에 색이 번져 그 수에 섞인다.
    // Chromium이 소프트웨어 GL 자동 대체를 없애는 중이라 켠다. 테스트는 자기 페이지만 연다(D-38).
    launchOptions: {
      args: ["--disable-lcd-text", "--enable-unsafe-swiftshader"],
    },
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
