import { defineConfig, devices } from "@playwright/test";

const externalBaseUrl = process.env.E2E_BASE_URL;
const basePath = process.env.E2E_BASE_PATH ?? "/";

export default defineConfig({
  testDir: "e2e",
  // 화면 찍기(shots.spec.ts)는 판단할 때만 켠다. 보통의 실행과 CI의 목록에는 없다(D-30).
  testIgnore: process.env.SCENE_SHOTS === "1" ? [] : ["**/shots.spec.ts"],
  reporter: "line",
  // 헤드리스는 소프트웨어 GL이라 앱이 낮은 화질로 시작하고(D-41) 첫 도착이 1초 안이다. 렌더러 이름을
  // 바꿔 높은 화질로 여는 검사는 혼자서 2초 남짓, 기본 병렬도에서는 5초를 넘긴다. 테스트 한도 30초는
  // 기본값이다.
  expect: { timeout: 10_000 },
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
