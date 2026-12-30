import { defineConfig, devices } from "@playwright/test";

const externalBaseUrl = process.env.E2E_BASE_URL;
const basePath = process.env.E2E_BASE_PATH ?? "/";

export default defineConfig({
  testDir: "e2e",
  reporter: "line",
  // 장비 장면은 환경 굽기와 셰이더 컴파일이 있어 소프트웨어 GL에서 첫 도착까지 4초쯤 걸린다. 여럿이
  // 함께 돌면 기본 5초와 30초가 모자란다. 기다리는 한도만 늘리고 검사는 그대로다.
  timeout: 90_000,
  expect: { timeout: 20_000 },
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
