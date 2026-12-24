import { expect, type Locator, test } from "@playwright/test";
import { AERIAL_DISPLAY_MAX } from "../src/render/lut";

// nm 축, 스케일 바, 범례, 표시 영역의 e2e(성공 기준 3, APP-05). 값을 바꾼 뒤에는 통계나 눈금 글자가
// 바뀔 때까지 기다린다(고정 sleep 없음).

const PANELS = ["mask", "aerial"] as const;

let consoleErrors: string[] = [];

test.beforeEach(async ({ page }) => {
  consoleErrors = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(String(err)));
  await page.goto("./");
  await expect(page.getByTestId("stat-center")).toHaveText(/\d\.\d{4}/);
});

test.afterEach(() => {
  // (7) 모든 검사가 끝난 뒤 콘솔에 error가 없다.
  expect(consoleErrors).toEqual([]);
});

/** 축의 눈금 값(data-tick 속성) */
async function tickValues(axis: Locator): Promise<number[]> {
  const raw = await axis
    .locator("[data-tick]")
    .evaluateAll((els) => els.map((el) => el.getAttribute("data-tick") ?? ""));
  return raw.map(Number);
}

/** 축의 눈금 글자(SVG 요소에는 innerText가 없어 textContent를 읽는다) */
async function tickTexts(axis: Locator): Promise<string[]> {
  return axis
    .locator("[data-tick]")
    .evaluateAll((els) => els.map((el) => (el.textContent ?? "").trim()));
}

test("(1) 기본 화면에서 두 패널의 축과 스케일 바가 보인다", async ({
  page,
}) => {
  for (const panel of PANELS) {
    await expect(page.getByTestId(`axis-x-${panel}`)).toBeVisible();
    await expect(page.getByTestId(`axis-y-${panel}`)).toBeVisible();
    await expect(page.getByTestId(`scalebar-${panel}`)).toBeVisible();
  }
});

test("(2) aerial x축 눈금이 -600부터 600까지 200 간격의 정수 7개다", async ({
  page,
}) => {
  const ticks = await tickValues(page.getByTestId("axis-x-aerial"));
  expect(ticks).toEqual([-600, -400, -200, 0, 200, 400, 600]);
  for (const v of ticks) expect(Number.isInteger(v)).toBe(true);
  // y축도 같은 표시 영역을 쓴다.
  expect(await tickValues(page.getByTestId("axis-y-aerial"))).toEqual(ticks);
});

test("(3) 두 패널의 x축 눈금 글자가 같다", async ({ page }) => {
  const mask = await tickTexts(page.getByTestId("axis-x-mask"));
  const aerial = await tickTexts(page.getByTestId("axis-x-aerial"));
  expect(mask.length).toBeGreaterThan(0);
  expect(mask).toEqual(aerial);
  expect(await tickTexts(page.getByTestId("axis-y-mask"))).toEqual(
    await tickTexts(page.getByTestId("axis-y-aerial")),
  );
});

test("(4) 기본 관심 영역(1200 nm)의 스케일 바는 200 nm다", async ({ page }) => {
  await expect(page.getByTestId("scalebar-aerial")).toHaveText("200 nm");
  await expect(page.getByTestId("scalebar-mask")).toHaveText("200 nm");
});

test("(5) 범례의 상한 라벨은 AERIAL_DISPLAY_MAX를 따르고 0.5와 1.0 눈금이 있다", async ({
  page,
}) => {
  const legend = page.getByTestId("legend-aerial");
  await expect(page.getByTestId("legend-max-label")).toHaveText(
    AERIAL_DISPLAY_MAX.toFixed(1),
  );
  await expect(legend).toContainText("1.0");
  await expect(legend).toContainText("0.5");
  // 설명 문장도 같은 상수에서 온다.
  await expect(page.getByTestId("legend-caption-aerial")).toContainText(
    `0~${AERIAL_DISPLAY_MAX.toFixed(1)}`,
  );
  await expect(page.getByTestId("legend-caption-aerial")).toContainText(
    "clear field",
  );
  await expect(page.getByTestId("legend-mask")).toBeVisible();
});

test("(6) 축 제목에 x (nm)과 y (nm)이 있다", async ({ page }) => {
  for (const panel of PANELS) {
    await expect(page.getByTestId(`axis-x-${panel}`)).toContainText("x (nm)");
    await expect(page.getByTestId(`axis-y-${panel}`)).toContainText("y (nm)");
  }
});
