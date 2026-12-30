import { expect, type Page, test } from "@playwright/test";
import { ko } from "../src/i18n/ko";
import { openAnalysis } from "./open";

// 읽기값, 키보드 읽기 커서, 기준점, 조건 패널, 반응형 배치의 e2e(APP-05, IMG-03). 값을 바꾼 뒤에는
// 글자가 바뀔 때까지 기다린다(고정 sleep 없음).

type PresetId =
  "dense_ls" | "iso_line" | "line_end" | "contact_array" | "l_shape";

const PLACEHOLDER = ko["readout.placeholder"];
const STALE = ko["readout.stale"];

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
  expect(consoleErrors).toEqual([]);
});

const readoutAerial = (page: Page) => page.getByTestId("readout-aerial");
const readoutMask = (page: Page) => page.getByTestId("readout-mask");
const interact = (page: Page, panel: "aerial" | "mask") =>
  page.getByTestId(`plot-interact-${panel}`);

/** 프리셋을 고르고 새 프리셋의 결과(마스크 톤과 기준점 문장)가 나타날 때까지 기다린다. */
async function selectPreset(page: Page, id: PresetId) {
  const before = await page.getByTestId("stats-anchor").innerText();
  await page.getByTestId(`preset-radio-${id}`).click();
  await expect(page.getByTestId(`preset-radio-${id}`)).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await expect(page.getByTestId("stats-anchor")).not.toHaveText(before);
}

test("(1) 처음에는 두 읽기값 줄이 안내 문구다", async ({ page }) => {
  await expect(readoutAerial(page)).toHaveText(PLACEHOLDER);
  await expect(readoutMask(page)).toHaveText(PLACEHOLDER);
});

test("(2) 포인터를 올리면 좌표와 값이 나오고 십자선이 두 패널에 함께 그려진다", async ({
  page,
}) => {
  await page.getByTestId("plot-aerial").hover();
  await expect(readoutAerial(page)).toContainText("x");
  await expect(readoutAerial(page)).toContainText("y");
  await expect(readoutAerial(page)).toContainText("nm");
  await expect(readoutAerial(page)).toContainText("강도");
  await expect(readoutAerial(page)).toContainText(/\d\.\d{4}/);
  await expect(readoutMask(page)).toContainText("투과율");
  await expect(page.getByTestId("crosshair-mask")).toBeVisible();
  await expect(page.getByTestId("crosshair-aerial")).toBeVisible();
});

test("(3) 포인터가 플롯을 벗어나면 안내 문구로 돌아가고 십자선이 사라진다", async ({
  page,
}) => {
  await page.getByTestId("plot-aerial").hover();
  await expect(page.getByTestId("crosshair-aerial")).toBeVisible();
  await page.mouse.move(2, 2);
  await expect(readoutAerial(page)).toHaveText(PLACEHOLDER);
  await expect(readoutMask(page)).toHaveText(PLACEHOLDER);
  await expect(page.getByTestId("crosshair-mask")).toHaveCount(0);
  await expect(page.getByTestId("crosshair-aerial")).toHaveCount(0);
});

test("(4) 기준점(+)은 커서가 없어도 두 패널에 항상 보인다", async ({
  page,
}) => {
  await expect(page.getByTestId("anchor-mask")).toBeVisible();
  await expect(page.getByTestId("anchor-aerial")).toBeVisible();
});

test("(5) Home이 기준점으로 보내고, 그 읽기값은 다섯 프리셋에서 패턴 중심 강도와 같다", async ({
  page,
}) => {
  for (const id of [
    "dense_ls",
    "iso_line",
    "line_end",
    "contact_array",
    "l_shape",
  ] as const) {
    if (id !== "dense_ls") await selectPreset(page, id);
    await interact(page, "aerial").focus();
    await page.keyboard.press("Home");
    await expect(readoutAerial(page)).toContainText("x 0.0 nm · y 0.0 nm");
    const center = await page.getByTestId("stat-center").innerText();
    await expect(readoutAerial(page)).toContainText(`강도 ${center}`);
  }
});

test("(6) 오른쪽 방향키는 한 칸, Shift와 함께면 열 칸 움직인다", async ({
  page,
}) => {
  // 읽기값은 워커의 답이 온 뒤에 바뀌므로 글자를 기다린다.
  // 밀집 L/S 기본값: 타일 1920 nm / 표시 격자 216 = 8.9 nm
  await interact(page, "aerial").focus();
  await page.keyboard.press("Home");
  await expect(readoutAerial(page)).toContainText("x 0.0 nm");
  await page.keyboard.press("ArrowRight");
  await expect(readoutAerial(page)).toContainText("x 8.9 nm");
  await page.keyboard.press("Home");
  await expect(readoutAerial(page)).toContainText("x 0.0 nm");
  await page.keyboard.press("Shift+ArrowRight");
  await expect(readoutAerial(page)).toContainText("x 88.9 nm");
  // 위쪽 방향키는 +y다.
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowUp");
  await expect(readoutAerial(page)).toContainText("x 0.0 nm · y 8.9 nm");
});

test("(6b) 포커스된 플롯의 읽기값 줄만 스크린 리더에 알린다", async ({
  page,
}) => {
  await expect(readoutAerial(page)).toHaveAttribute("aria-live", "off");
  await interact(page, "aerial").focus();
  await expect(readoutAerial(page)).toHaveAttribute("aria-live", "polite");
  await expect(readoutMask(page)).toHaveAttribute("aria-live", "off");
  await interact(page, "mask").focus();
  await expect(readoutMask(page)).toHaveAttribute("aria-live", "polite");
  await expect(readoutAerial(page)).toHaveAttribute("aria-live", "off");
});

test("(7) Esc는 읽기 커서를 지운다", async ({ page }) => {
  await interact(page, "aerial").focus();
  await page.keyboard.press("ArrowRight");
  await expect(readoutAerial(page)).toContainText("강도");
  await expect(page.getByTestId("crosshair-mask")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(readoutAerial(page)).toHaveText(PLACEHOLDER);
  await expect(page.getByTestId("crosshair-aerial")).toHaveCount(0);
});

test("(8) 기준점의 마스크 투과율: 콘택 구멍 중심은 1.00, 밀집 라인 중심은 0.00", async ({
  page,
}) => {
  // 밀집 L/S: 기준점은 중앙 라인의 중심이고 라인은 크롬이다.
  await interact(page, "mask").focus();
  await page.keyboard.press("Home");
  await expect(readoutMask(page)).toContainText("투과율 0.00");

  await selectPreset(page, "contact_array");
  await expect(page.getByTestId("mask-tone")).toContainText("뚫린 구멍");
  await interact(page, "mask").focus();
  await page.keyboard.press("Home");
  await expect(readoutMask(page)).toContainText("투과율 1.00");
});

test("(9) 계산되지 않음 상태에서는 포인터를 올려도 값을 읽지 않는다", async ({
  page,
}) => {
  const cd = page.getByTestId("control-cd-input");
  await cd.fill("500");
  await cd.press("Enter");
  await expect(page.getByTestId("badge-not-computed")).toBeVisible();
  await page.getByTestId("plot-aerial").hover();
  await expect(readoutAerial(page)).toHaveText(STALE);
  await expect(readoutMask(page)).toHaveText(STALE);
});

test("(10) 통계 타일 아래에 기준점 설명 문장이 있고 프리셋에 따라 바뀐다", async ({
  page,
}) => {
  const anchor = page.getByTestId("stats-anchor");
  await expect(anchor).toHaveText("기준점(+): 중앙 라인의 중심");
  await selectPreset(page, "line_end");
  await expect(anchor).toHaveText("기준점(+): 두 라인 끝 사이 간격의 중점");
});

const conditions = (page: Page) => page.getByTestId("conditions-panel");
const computeInfo = (page: Page) => page.getByTestId("compute-info");

test("(11) 조건 패널과 계산 정보에 코어가 계산한 값이 나온다 (밀집 L/S)", async ({
  page,
}) => {
  for (const v of ["193", "1.35", "0.7", "0.9", "4x"]) {
    await expect(conditions(page)).toContainText(v);
  }
  await expect(conditions(page)).toContainText("디포커스");
  await expect(conditions(page)).toContainText("원점 = 타일 중심, +y = 위쪽");
  for (const v of ["54 × 54", "1920", "6120"]) {
    await expect(computeInfo(page)).toContainText(v);
  }
  await expect(computeInfo(page)).not.toContainText(
    ko["compute.tile.isolated"],
  );
});

test("(12) 해상 한계 피치는 주기 프리셋에만 나오고 계산 정보가 프리셋을 따른다", async ({
  page,
}) => {
  await expect(page.getByTestId("conditions-cutoff")).toContainText(/^75/);
  await expect(conditions(page)).toContainText(ko["conditions.cutoff.hint"]);
  await selectPreset(page, "iso_line");
  await expect(page.getByTestId("conditions-cutoff")).toHaveCount(0);
  await expect(conditions(page)).not.toContainText(
    ko["conditions.cutoff.hint"],
  );
  for (const v of ["120 × 120", "4096", "6120", ko["compute.tile.isolated"]]) {
    await expect(computeInfo(page)).toContainText(v);
  }
});

test("(13) 조건 패널과 계산 정보에는 입력이나 버튼이 없다", async ({
  page,
}) => {
  for (const panel of [conditions(page), computeInfo(page)]) {
    await expect(panel.locator("input, button, [role=slider]")).toHaveCount(0);
  }
});

test("(14) 4x 축소는 조건 패널에만 나온다", async ({ page }) => {
  const outside = await page.evaluate(() => {
    const clone = document.body.cloneNode(true) as HTMLElement;
    for (const el of clone.querySelectorAll("[data-testid=conditions-panel]")) {
      el.remove();
    }
    return clone.textContent ?? "";
  });
  expect(outside).not.toContain("4x");
  await expect(conditions(page)).toContainText("4x");
});

async function box(page: Page, testId: string) {
  const b = await page.getByTestId(testId).boundingBox();
  if (!b) throw new Error(`${testId}의 위치를 알 수 없다`);
  return b;
}

test("(15) 세 구간의 배치: 1280, 1000, 800 px", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  let mask = await box(page, "plot-mask");
  let aerial = await box(page, "plot-aerial");
  let preset = await box(page, "preset-radio-dense_ls");
  expect(Math.abs(mask.y - aerial.y)).toBeLessThan(1);
  expect(preset.x + preset.width).toBeLessThanOrEqual(mask.x);

  await page.setViewportSize({ width: 1000, height: 900 });
  mask = await box(page, "plot-mask");
  aerial = await box(page, "plot-aerial");
  preset = await box(page, "preset-radio-dense_ls");
  expect(Math.abs(mask.y - aerial.y)).toBeLessThan(1);
  expect(preset.y + preset.height).toBeLessThanOrEqual(mask.y);
  // 플롯 한 변은 300px 이상이다.
  expect(mask.width).toBeGreaterThanOrEqual(300);

  await page.setViewportSize({ width: 800, height: 900 });
  mask = await box(page, "plot-mask");
  aerial = await box(page, "plot-aerial");
  expect(mask.y + mask.height).toBeLessThanOrEqual(aerial.y);
  // 한 열로 쌓일 때 광학 조건은 두 플롯보다 아래에 있다.
  const cond = await box(page, "conditions-panel");
  expect(cond.y).toBeGreaterThanOrEqual(aerial.y + aerial.height);
});

test("(16) 360, 800, 1000, 1280 px 어디서도 가로 스크롤이 없다", async ({
  page,
}) => {
  for (const width of [360, 800, 1000, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(overflow, `너비 ${width}px`).toBeLessThanOrEqual(0);
  }
});

test("(17) Tab만으로 주요 컨트롤과 두 플롯에 차례로 닿는다", async ({
  page,
}) => {
  await page.getByTestId("app-title").click();
  const reached: string[] = [];
  // 레지스트의 세 자리가 늘어 aerial 플롯까지의 상한은 35번이다(02.1-UI-SPEC "Accessibility Contract").
  for (let i = 0; i < 35; i++) {
    await page.keyboard.press("Tab");
    const id = await page.evaluate(
      () =>
        document.activeElement
          ?.closest("[data-testid]")
          ?.getAttribute("data-testid") ?? "",
    );
    // 한 바퀴를 돌아 처음 요소로 돌아오면 멈춘다.
    if (id && reached.includes(id)) break;
    if (id) reached.push(id);
  }
  const order = [
    "preset-radio-dense_ls",
    "control-pitch-slider",
    "control-pitch-input",
    "control-cd-slider",
    "control-cd-input",
    "view-roi",
    "plot-interact-mask",
    "plot-interact-aerial",
  ];
  const positions = order.map((id) => reached.indexOf(id));
  for (const [i, id] of order.entries()) {
    expect(
      positions[i],
      `${id}에 Tab으로 닿는다: ${reached.join(" > ")}`,
    ).toBeGreaterThanOrEqual(0);
    // 각 요소가 한 번씩만 포커스를 받는다.
    expect(reached.filter((r) => r === id)).toHaveLength(1);
  }
  expect([...positions].sort((a, b) => a - b)).toEqual(positions);
});
