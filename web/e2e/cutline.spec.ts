import { expect, type Locator, type Page, test } from "@playwright/test";
import { ko } from "../src/i18n/ko";

// 컷라인 그래프와 임계선의 e2e(성공 기준 2와 4의 그래프). 값을 바꾼 뒤에는 화면의 글자나 속성이
// 바뀔 때까지 기다린다(고정 sleep 없음).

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
  expect(consoleErrors).toEqual([]);
});

async function box(page: Page, testId: string) {
  const b = await page.getByTestId(testId).boundingBox();
  if (!b) throw new Error(`${testId}의 위치를 알 수 없다`);
  return b;
}

/** 눈금 글자와 그 가운데의 화면 x */
const ticks = (axis: Locator) =>
  axis.locator("[data-tick]").evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      return { text: el.textContent ?? "", x: r.x + r.width / 2 };
    }),
  );
const tickTexts = async (axis: Locator) =>
  (await ticks(axis)).map((t) => t.text);

async function commit(page: Page, field: string, value: string) {
  const input = page.getByTestId(`control-${field}-input`);
  await input.fill(value);
  await input.press("Enter");
}

/** 슬라이더를 포인터로 잡는다. 놓지 않는다. */
async function grab(page: Page, field: string) {
  const b = await box(page, `control-${field}-slider`);
  const y = b.y + b.height / 2;
  await page.mouse.move(b.x + b.width / 2, y);
  await page.mouse.down();
  return { to: (at: number) => page.mouse.move(b.x + b.width * at, y) };
}

const thresholdY = async (page: Page) =>
  (await box(page, "threshold-line")).y - (await box(page, "plot-cutline")).y;

const curvePoints = (page: Page) =>
  page.getByTestId("cutline-curve").locator("polyline").getAttribute("points");

const canvasPixels = (page: Page) =>
  page
    .getByTestId("plot-aerial")
    .locator("canvas")
    .evaluate((c) => (c as HTMLCanvasElement).toDataURL());

const statTexts = (page: Page) =>
  Promise.all(
    ["stat-min", "stat-max", "stat-center"].map((id) =>
      page.getByTestId(id).innerText(),
    ),
  );

test("(1) 그래프의 x 위치와 눈금이 aerial 히트맵과 같다", async ({ page }) => {
  await expect(page.getByTestId("cutline-curve")).toBeVisible();
  const heat = await box(page, "plot-aerial");
  const graph = await box(page, "plot-cutline");
  expect(Math.abs(graph.x - heat.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(graph.width - heat.width)).toBeLessThanOrEqual(1);
  expect(graph.height).toBe(176);
  const want = await ticks(page.getByTestId("axis-x-aerial"));
  const got = await ticks(page.getByTestId("axis-x-cutline"));
  expect(got.map((t) => t.text)).toEqual(want.map((t) => t.text));
  for (const [i, t] of got.entries()) {
    expect(Math.abs(t.x - want[i].x)).toBeLessThanOrEqual(1);
  }
  await expect(page.getByTestId("axis-x-cutline")).toContainText("x (nm)");
  await expect(page.getByTestId("plot-cutline")).toHaveAttribute(
    "aria-label",
    /^컷라인 강도 그래프, y = 0 nm\. 최소 \d\.\d{4}, 최대 \d\.\d{4}, 임계선 0\.2250\.$/,
  );
});

test("(2) 곡선은 513점이고 양 끝이 플롯의 양 끝이다", async ({ page }) => {
  const points = ((await curvePoints(page)) ?? "").split(" ");
  expect(points).toHaveLength(513);
  expect(Number(points[0].split(",")[0])).toBeCloseTo(0, 6);
  expect(Number(points[512].split(",")[0])).toBeCloseTo(100, 6);
});

test("(3) 도즈는 임계선만 옮기고 통계, 히트맵, 곡선, 상태 칩은 그대로다", async ({
  page,
}) => {
  await expect(page.getByTestId("threshold-explain")).toContainText(
    "임계선 = 임계값 0.225 ÷ 도즈 1.00 = 0.2250",
  );
  const before = {
    y: await thresholdY(page),
    stats: await statTexts(page),
    pixels: await canvasPixels(page),
    points: await curvePoints(page),
  };
  await commit(page, "dose", "1.25");
  const explain = page.getByTestId("threshold-explain");
  for (const part of ["0.225", "1.25", "0.1800"]) {
    await expect(explain).toContainText(part);
  }
  // 값이 작아지면 선은 아래로 간다.
  expect(await thresholdY(page)).toBeGreaterThan(before.y + 1);
  expect(await statTexts(page)).toEqual(before.stats);
  expect(await canvasPixels(page)).toBe(before.pixels);
  expect(await curvePoints(page)).toBe(before.points);
  await expect(page.getByTestId("result-status")).toHaveText(
    ko["status.final"],
  );
  await expect(page.getByTestId("dose-hint")).toHaveText(
    "도즈는 그래프의 임계선만 옮깁니다.",
  );
});

/** 화면 낭독기용 live 영역의 글자가 바뀔 때마다 적는다. 돌려주는 함수는 지금까지의 기록이다. */
async function watchAnnouncements(page: Page) {
  await page.evaluate(() => {
    const region = document.querySelector("p.sr-only[aria-live]");
    if (!region) throw new Error("live 영역이 없다");
    const log: string[] = [];
    (window as unknown as { __announced: string[] }).__announced = log;
    new MutationObserver(() => log.push(region.textContent ?? "")).observe(
      region,
      { childList: true, characterData: true, subtree: true },
    );
  });
  return () =>
    page.evaluate(
      () => (window as unknown as { __announced: string[] }).__announced,
    );
}

test("(3b) 도즈를 방향키로 옮겨도 계산 완료를 다시 알리지 않는다", async ({
  page,
}) => {
  const announced = await watchAnnouncements(page);
  const explain = page.getByTestId("threshold-explain");
  const thumb = page.getByTestId("control-dose-slider").getByRole("slider");
  await thumb.focus();
  for (const dose of ["1.01", "1.02", "1.03"]) {
    await thumb.press("ArrowRight");
    await expect(explain).toContainText(`도즈 ${dose}`);
  }
  expect(await announced()).toEqual([]);
  // 영상이 바뀌는 값은 지금처럼 다시 알린다.
  await commit(page, "cd", "70");
  await expect.poll(announced).toContain(ko["status.done_sr"]);
});

test("(4) 느린 패턴에서 도즈를 끌어도 최종 영상이 그대로다", async ({
  page,
}) => {
  await page.getByTestId("preset-radio-l_shape").click();
  await expect(page.getByTestId("axis-x-cutline")).toBeVisible();
  await expect(page.getByTestId("plot-cutline")).toHaveAttribute(
    "aria-label",
    /y = 250 nm/,
  );
  const status = page.getByTestId("result-status");
  await expect(status).toHaveText(ko["status.final"]);
  const before = { stats: await statTexts(page), y: await thresholdY(page) };
  const pixels = await canvasPixels(page);
  const slider = await grab(page, "dose");
  for (const at of [0.6, 0.75, 0.9]) {
    await slider.to(at);
    await expect(status).toHaveText(ko["status.final"]);
  }
  await expect.poll(() => thresholdY(page)).toBeGreaterThan(before.y + 1);
  expect(await statTexts(page)).toEqual(before.stats);
  expect(await canvasPixels(page)).toBe(pixels);
  await page.mouse.up();
  await expect(status).toHaveText(ko["status.final"]);
});

test("(5) 라인 엔드는 세로선으로 시작하고 가로축이 y다", async ({ page }) => {
  await page.getByTestId("preset-radio-line_end").click();
  await expect(page.getByTestId("axis-x-cutline")).toContainText("y (nm)");
  await expect(page.getByTestId("plot-cutline")).toHaveAttribute(
    "aria-label",
    /x = 0 nm/,
  );
  // 히트맵의 선은 세로다: 위에서 아래까지이고 가운데를 지난다.
  for (const panel of ["mask", "aerial"]) {
    const line = page.getByTestId(`cutline-${panel}`).locator("line").last();
    await expect(line).toHaveAttribute("x1", "50%");
    await expect(line).toHaveAttribute("x2", "50%");
    await expect(line).toHaveAttribute("y2", "100%");
  }
});

test("(6) 계산되지 않음이면 곡선과 임계선을 흐리게 남긴다", async ({
  page,
}) => {
  const curve = page.getByTestId("cutline-curve");
  const line = page.getByTestId("threshold-line");
  await expect(curve).toHaveCSS("opacity", "1");
  const points = await curvePoints(page);
  await commit(page, "cd", "500");
  await expect(page.getByTestId("result-status")).toHaveText("계산되지 않음");
  await expect(curve).toHaveCSS("opacity", "0.4");
  await expect(line).toHaveCSS("opacity", "0.4");
  expect(await curvePoints(page)).toBe(points);
});

test("(7) 전체 보기면 그래프의 범위와 눈금이 함께 바뀐다", async ({ page }) => {
  const axis = page.getByTestId("axis-x-cutline");
  const roi = await tickTexts(axis);
  await page.getByTestId("view-full").click();
  await expect.poll(() => tickTexts(axis)).not.toEqual(roi);
  expect(await tickTexts(axis)).toEqual(
    await tickTexts(page.getByTestId("axis-x-aerial")),
  );
  // 새 범위의 표본이 오면 곡선이 다시 양 끝까지 간다.
  await expect
    .poll(async () => {
      const points = ((await curvePoints(page)) ?? "").split(" ");
      return Number(points[0].split(",")[0]).toFixed(3);
    })
    .toBe("0.000");
});
