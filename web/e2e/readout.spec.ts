import { expect, type Page, test } from "@playwright/test";
import { ko } from "../src/i18n/ko";

// 읽기값, 키보드 읽기 커서, 기준점, 조건 패널, 반응형 배치의 e2e(APP-05, IMG-03). 값을 바꾼 뒤에는
// 글자가 바뀔 때까지 기다린다(고정 sleep 없음).

type PresetId = "dense_ls" | "iso_line" | "line_end" | "contact_array";

const PLACEHOLDER = ko["readout.placeholder"];
const STALE = ko["readout.stale"];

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

const readoutAerial = (page: Page) => page.getByTestId("readout-aerial");
const readoutMask = (page: Page) => page.getByTestId("readout-mask");
const interact = (page: Page, panel: "aerial" | "mask") =>
  page.getByTestId(`plot-interact-${panel}`);

/** 읽기값 줄에서 x, y(nm)를 읽는다. 음수 부호는 U+2212다. */
async function readXY(page: Page): Promise<{ x: number; y: number }> {
  const text = (await readoutAerial(page).innerText()).replaceAll(
    "\u2212",
    "-",
  );
  const m = text.match(/x (-?[\d.]+) nm · y (-?[\d.]+) nm/);
  if (!m) throw new Error(`읽기값 줄에서 좌표를 읽지 못했다: ${text}`);
  return { x: Number(m[1]), y: Number(m[2]) };
}

async function readIntensity(page: Page): Promise<number> {
  const text = await readoutAerial(page).innerText();
  const m = text.match(/강도 ([\d.]+)/);
  if (!m) throw new Error(`읽기값 줄에서 강도를 읽지 못했다: ${text}`);
  return Number(m[1]);
}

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

test("(5) Home이 기준점으로 보내고, 그 읽기값은 통계 타일의 패턴 중심 강도와 가깝다", async ({
  page,
}) => {
  await interact(page, "aerial").focus();
  await page.keyboard.press("Home");
  await expect(readoutAerial(page)).toContainText("x 0.0 nm · y 0.0 nm");
  const read = await readIntensity(page);
  const center = Number(await page.getByTestId("stat-center").innerText());
  // 읽기값은 표시 격자의 양선형 보간이고 통계는 코어의 대역 제한 보간이라 조금 다르다(SUMMARY 참고).
  expect(Math.abs(read - center)).toBeLessThanOrEqual(0.02);
});

test("(6) 오른쪽 방향키는 한 칸, Shift와 함께면 열 칸 움직인다", async ({
  page,
}) => {
  await interact(page, "aerial").focus();
  await page.keyboard.press("Home");
  await expect(readoutAerial(page)).toContainText("x 0.0 nm");
  await page.keyboard.press("ArrowRight");
  const one = (await readXY(page)).x;
  // 밀집 L/S 기본값: 타일 1920 nm / 표시 격자 216 = 8.9 nm
  expect(one).toBeGreaterThan(8.5);
  expect(one).toBeLessThan(9.3);
  await page.keyboard.press("Home");
  await expect(readoutAerial(page)).toContainText("x 0.0 nm");
  await page.keyboard.press("Shift+ArrowRight");
  const ten = (await readXY(page)).x;
  expect(Math.abs(ten - 10 * one)).toBeLessThan(1);
  // 위쪽 방향키는 +y다.
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowUp");
  expect((await readXY(page)).y).toBeGreaterThan(8.5);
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
