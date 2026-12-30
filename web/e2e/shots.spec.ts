import { expect, type Page, test } from "@playwright/test";
import { pretendHardwareGpu } from "./renderer";

// 모양을 판단할 화면을 찍는다(D-30). 단정이 아니라 찍기라서 `SCENE_SHOTS=1`일 때만 시험 목록에 든다
// (playwright.config.ts). 쓰는 곳은 `web/test-results/scene-shots/`이고, Playwright가 다음에 실행을 시작할
// 때 지운다.
//
//   SCENE_SHOTS=1 npx playwright test shots.spec.ts --workers=1
//
// GPU가 있는 사용자가 보는 `high`로 찍는다. 카메라를 옮겨도 `low`로 내려가지 않게 움직임 줄이기를 켠다.
// `-low`가 붙은 것만 헤드리스가 고르는 낮은 화질 그대로다.

interface State {
  name: string;
  address: string;
  /** 연 뒤에 누를 것 */
  press?: string;
  /** 누른 뒤의 정거장 */
  at?: string;
}

const SCENE: State[] = [
  { name: "overview", address: "./" },
  { name: "rail-source", address: "./", press: "rail-source" },
  { name: "rail-mask", address: "./", press: "rail-mask" },
  { name: "rail-pupil", address: "./", press: "rail-pupil" },
  { name: "rail-aerial", address: "./", press: "rail-aerial" },
  { name: "rail-wafer", address: "./", press: "rail-wafer" },
  { name: "level-mask", address: "./", press: "ladder-mask" },
  { name: "level-wafer", address: "./", press: "ladder-wafer" },
  { name: "level-field", address: "./", press: "ladder-field" },
  { name: "level-pattern", address: "./", press: "ladder-pattern" },
  { name: "pattern-light", address: "./?at=pattern&show=light" },
  { name: "pattern-resist", address: "./?at=pattern&show=resist" },
  {
    name: "pattern-section",
    address: "./?at=pattern&show=resist",
    press: "section-toggle",
  },
  { name: "machine-resist", address: "./?show=resist" },
  { name: "part-lens", address: "./", press: "part-lens", at: "lens" },
  {
    name: "l-pattern-top",
    address: "./?p=l_shape&at=pattern&show=light",
    press: "view-top",
  },
  {
    name: "contact-resist",
    address: "./?p=contact_array&dose=1.5&at=pattern&show=resist",
  },
  {
    name: "dipole-pupil",
    address: "./?src=dipole_x",
    press: "rail-pupil",
    at: "lens",
  },
  // 모양 손질(D-42)을 보는 상태. 위의 이름과 순서는 전의 화면과 견주려고 그대로 둔다.
  { name: "part-laser", address: "./", press: "part-laser", at: "laser" },
  { name: "part-hood", address: "./", press: "part-hood", at: "hood" },
  { name: "part-stage", address: "./", press: "part-stage", at: "stage" },
  {
    name: "l-stage",
    address: "./?p=l_shape",
    press: "part-stage",
    at: "stage",
  },
  // 띄운 후드 아래에서 고립 패턴의 형상이 보이는지 본다.
  { name: "overview-l", address: "./?p=l_shape" },
  {
    name: "rail-wafer-l",
    address: "./?p=l_shape",
    press: "rail-wafer",
  },
  {
    name: "iso-pupil",
    address: "./?p=iso_line",
    press: "rail-pupil",
    at: "lens",
  },
  // 광원의 상이 겹쳐 0차만 윤곽이고 나머지에는 기호가 남는 상태(콘택 격자)와 L 형상의 스펙트럼
  {
    name: "contact-pupil",
    address: "./?p=contact_array",
    press: "rail-pupil",
    at: "lens",
  },
  {
    name: "l-pupil",
    address: "./?p=l_shape",
    press: "rail-pupil",
    at: "lens",
  },
  // 렌즈 정거장에서 광원의 모양이 갈리는지(D-42 L8) 환형, 다이폴 x와 나란히 본다.
  {
    name: "dipole-y-pupil",
    address: "./?src=dipole_y",
    press: "rail-pupil",
    at: "lens",
  },
  {
    name: "cquad-pupil",
    address: "./?src=cquad",
    press: "rail-pupil",
    at: "lens",
  },
  {
    name: "quasar-pupil",
    address: "./?src=quasar",
    press: "rail-pupil",
    at: "lens",
  },
];

const ANALYSIS: State[] = [
  { name: "analysis-contour", address: "./?screen=2d" },
  { name: "l-analysis", address: "./?screen=2d&p=l_shape" },
];

const scene = (page: Page) => page.getByTestId("scene");

/**
 * 카메라가 서고 최종 결과가 그려질 때까지 기다린다. 웨이퍼와 노광 필드 단계에는 결과를 그리는 것이 없어
 * 장면이 결과의 상태를 적지 않는다.
 */
async function settled(page: Page) {
  await expect(scene(page)).toHaveAttribute("data-camera", "idle");
  const level = await scene(page).getAttribute("data-level");
  if (level === "wafer" || level === "field") return;
  await expect(scene(page)).toHaveAttribute("data-result-state", "final");
  await expect(scene(page)).toHaveAttribute("data-result-version", /^[1-9]/);
}

async function shoot(page: Page, file: string) {
  // 올라간 텍스처와 라벨의 자리가 화면에 나온 뒤에 찍는다.
  await page.waitForTimeout(500);
  const { rootDir } = test.info().config;
  const viewport = page.viewportSize();
  await page.screenshot({
    path: `${rootDir}/../test-results/scene-shots/${viewport?.width}x${viewport?.height}-${file}.png`,
    scale: "css",
  });
}

async function shootScene(page: Page, state: State, file = state.name) {
  await page.goto(state.address);
  await settled(page);
  if (state.press) {
    await page.getByTestId(state.press).click();
    if (state.at) {
      await expect(scene(page)).toHaveAttribute("data-at", state.at);
    }
    await settled(page);
    // 누른 것이 화면 아래에 있으면 페이지가 밀려 있다. 첫 화면을 찍는다.
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.mouse.move(0, 0);
  }
  await shoot(page, file);
}

async function shootAnalysis(page: Page, state: State) {
  await page.goto(state.address);
  await expect(page.getByTestId("result-status")).toHaveAttribute(
    "data-quality",
    "final",
  );
  await expect(page.getByTestId("contour-aerial")).toHaveAttribute("d", /^M/);
  await page
    .getByTestId("plot-aerial")
    .evaluate((el) => el.scrollIntoView({ block: "center" }));
  await shoot(page, state.name);
}

const SIZES = [
  { width: 1280, height: 720, touch: false },
  { width: 390, height: 844, touch: true },
];

for (const { width, height, touch } of SIZES) {
  test.describe(`${width}x${height}`, () => {
    test.use({
      viewport: { width, height },
      hasTouch: touch,
      // 폰은 화소가 촘촘하다. 그림은 CSS 크기로 저장한다.
      deviceScaleFactor: touch ? 2 : 1,
      contextOptions: { reducedMotion: "reduce" },
    });

    for (const state of SCENE) {
      test(state.name, async ({ page }) => {
        await pretendHardwareGpu(page);
        await shootScene(page, state);
      });
    }
    for (const state of ANALYSIS) {
      test(state.name, async ({ page }) => {
        await shootAnalysis(page, state);
      });
    }
  });
}

test.describe("낮은 화질", () => {
  test.use({
    viewport: { width: 1280, height: 720 },
    contextOptions: { reducedMotion: "reduce" },
  });

  for (const state of [
    { name: "overview", address: "./" },
    { name: "part-lens", address: "./?at=lens" },
    { name: "level-wafer", address: "./?at=wafer" },
  ]) {
    test(`${state.name}-low`, async ({ page }) => {
      await shootScene(page, state, `${state.name}-low`);
      await expect(scene(page)).toHaveAttribute("data-tier", "low");
    });
  }
});
