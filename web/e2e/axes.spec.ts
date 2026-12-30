import { expect, type Locator, type Page, test } from "@playwright/test";
import { AERIAL_DISPLAY_MAX } from "../src/render/lut";
import { openAnalysis } from "./open";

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
  await openAnalysis(page, "./");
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

const STAT_IDS = ["stat-min", "stat-max", "stat-center"] as const;

async function stats(page: Page): Promise<string[]> {
  return Promise.all(
    STAT_IDS.map(async (id) => (await page.getByTestId(id).innerText()).trim()),
  );
}

test("(8) 기본은 관심 영역이고 캡션과 미니맵이 있으며 타일 경계선은 없다", async ({
  page,
}) => {
  await expect(page.getByTestId("view-roi")).toHaveAttribute(
    "data-state",
    "on",
  );
  await expect(page.getByTestId("view-full")).toHaveAttribute(
    "data-state",
    "off",
  );
  const caption = page.getByTestId("tile-caption");
  await expect(caption).toContainText("1920");
  await expect(caption).toContainText("1200");
  await expect(page.getByTestId("minimap")).toBeVisible();
  await expect(page.getByTestId("tile-boundary-aerial")).toHaveCount(0);
  await expect(page.getByTestId("tile-boundary-mask")).toHaveCount(0);
});

test("(9) 전체 보기에서는 경계선이 보이고 축과 스케일 바가 남으며 눈금이 바뀐다", async ({
  page,
}) => {
  await page.getByTestId("view-full").click();
  await expect(page.getByTestId("tile-boundary-mask")).toBeVisible();
  await expect(page.getByTestId("tile-boundary-aerial")).toBeVisible();
  for (const panel of PANELS) {
    await expect(page.getByTestId(`axis-x-${panel}`)).toBeVisible();
    await expect(page.getByTestId(`axis-y-${panel}`)).toBeVisible();
    await expect(page.getByTestId(`scalebar-${panel}`)).toBeVisible();
  }
  await expect
    .poll(() => tickValues(page.getByTestId("axis-x-aerial")))
    .toEqual([-500, 0, 500]);
  await expect(page.getByTestId("tile-caption")).toContainText("전체 표시");
  await expect(page.getByTestId("minimap")).toBeVisible();
});

test("(10) 보기를 바꿔도 요약 통계는 같다", async ({ page }) => {
  const before = await stats(page);
  await page.getByTestId("view-full").click();
  await expect(page.getByTestId("tile-boundary-aerial")).toBeVisible();
  expect(await stats(page)).toEqual(before);
  await page.getByTestId("view-roi").click();
  await expect(page.getByTestId("tile-boundary-aerial")).toHaveCount(0);
  expect(await stats(page)).toEqual(before);
});

test("(11) 전체 보기에서 고립 라인으로 바꿔도 전체 보기가 남고 값이 새 타일을 따른다", async ({
  page,
}) => {
  await page.getByTestId("view-full").click();
  await page.getByTestId("preset-radio-iso_line").click();
  await expect(page.getByTestId("tile-caption")).toContainText("4096");
  await expect(page.getByTestId("view-full")).toHaveAttribute(
    "data-state",
    "on",
  );
  await expect(page.getByTestId("scalebar-aerial")).toHaveText("500 nm");
  await expect(page.getByTestId("boundary-caption")).toHaveText(
    "점선 = 계산 윈도 경계",
  );
  await expect(page.getByTestId("tile-boundary-aerial")).toBeVisible();
});

test("(12) 밀집 L/S와 콘택 어레이의 경계 문구는 주기 경계다", async ({
  page,
}) => {
  const periodic = "점선 = 주기 경계(바깥은 같은 패턴이 반복됩니다)";
  await expect(page.getByTestId("boundary-caption")).toHaveText(periodic);
  await page.getByTestId("preset-radio-contact_array").click();
  await expect(page.getByTestId("preset-radio-contact_array")).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await expect(page.getByTestId("boundary-caption")).toHaveText(periodic);
  await page.getByTestId("preset-radio-l_shape").click();
  await expect(page.getByTestId("boundary-caption")).toHaveText(
    "점선 = 계산 윈도 경계",
  );
});

test("(13) 선택된 토글을 다시 눌러도 선택이 풀리지 않는다", async ({
  page,
}) => {
  await page.getByTestId("view-roi").click();
  await expect(page.getByTestId("view-roi")).toHaveAttribute(
    "data-state",
    "on",
  );
  await page.getByTestId("view-full").click();
  await page.getByTestId("view-full").click();
  await expect(page.getByTestId("view-full")).toHaveAttribute(
    "data-state",
    "on",
  );
  await expect(page.getByTestId("view-roi")).toHaveAttribute(
    "data-state",
    "off",
  );
});

test("(14) 뷰포트 360px에서 가로 스크롤이 없다", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await expect(page.getByTestId("axis-x-aerial")).toBeVisible();
  const overflow = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }));
  expect(overflow.scroll).toBeLessThanOrEqual(overflow.client);
  // 툴바는 패널 위에 한 번만 있다.
  await expect(page.getByTestId("view-roi")).toHaveCount(1);
});

test("(15) 1.0 눈금은 키보드 포커스에서 clear field 설명 툴팁을 보인다", async ({
  page,
}) => {
  const legend = page.getByTestId("legend-aerial");
  const clear = legend.locator('[tabindex="0"]');
  await expect(clear).toHaveText("1.0");
  await clear.focus();
  await expect(page.getByRole("tooltip").first()).toContainText(
    "마스크 없이 빛이 그대로 통과했을 때의 강도를 1.0으로 맞춘 값입니다.",
  );
});
