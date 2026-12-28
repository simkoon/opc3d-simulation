import { expect, type Page, test } from "@playwright/test";
import { ko } from "../src/i18n/ko";

// 광학 컨트롤의 e2e(IMG-02, D-24). 값을 확정한 뒤에는 통계 글자나 칸의 글자가 바뀔 때까지
// 기다린다(고정 sleep 없음).

const STAT_IDS = ["stat-min", "stat-max", "stat-center"] as const;

let consoleErrors: string[] = [];

test.beforeEach(async ({ page }) => {
  consoleErrors = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(String(err)));
  await page.goto("./");
  await expect(page.getByTestId("control-na-input")).toBeVisible();
  await expect(page.getByTestId("stat-center")).toHaveText(/\d\.\d{4}/);
});

test.afterEach(() => {
  expect(consoleErrors).toEqual([]);
});

async function stats(page: Page): Promise<string[]> {
  return Promise.all(
    STAT_IDS.map(async (id) => (await page.getByTestId(id).innerText()).trim()),
  );
}

async function commitNa(page: Page, text: string) {
  const input = page.getByTestId("control-na-input");
  await input.fill(text);
  await input.press("Enter");
}

/** 최소 강도와 최대 강도의 글자가 같은가. 균일한 영상이면 true다. */
async function uniform(page: Page): Promise<boolean> {
  const [min, max] = await stats(page);
  return min === max;
}

test("(1) NA 0.8은 0차만 통과해 최소와 최대가 같고 1.35로 되돌리면 달라진다", async ({
  page,
}) => {
  expect(await uniform(page)).toBe(false);

  await commitNa(page, "0.8");
  await expect.poll(() => uniform(page)).toBe(true);
  // 계산이 거부된 것이 아니라 계산된 균일한 결과다.
  await expect(page.getByTestId("badge-not-computed")).toHaveCount(0);

  await commitNa(page, "1.35");
  await expect.poll(() => uniform(page)).toBe(false);
});

test("(2) 프리셋을 바꾸고 치수를 되돌려도 NA는 남고 광학 되돌리기만 1.35로 만든다", async ({
  page,
}) => {
  const na = page.getByTestId("control-na-input");
  await commitNa(page, "1.20");
  await expect(na).toHaveValue("1.20");

  const before = (await stats(page)).join("|");
  await page.getByTestId("preset-radio-iso_line").click();
  await expect.poll(async () => (await stats(page)).join("|")).not.toBe(before);
  await expect(na).toHaveValue("1.20");

  // 치수가 기본값이면 되돌리기는 aria-disabled라 누를 수 없다. 치수를 하나 바꾼 뒤에 되돌린다.
  const cd = page.getByTestId("control-cd-input");
  await cd.fill("61");
  await cd.press("Enter");
  await page.getByTestId("controls-reset").click();
  await expect(cd).toHaveValue("60");
  await expect(na).toHaveValue("1.20");

  await page.getByTestId("optics-reset").click();
  await expect(na).toHaveValue("1.35");
});

test("(3) NA 1.36은 허용 범위를 적고 계산하지 않는다", async ({ page }) => {
  await commitNa(page, "1.36");
  const error = page.getByTestId("control-na-error");
  await expect(error).toContainText("0.60");
  await expect(error).toContainText("1.35");
  // NA는 단위가 없다.
  await expect(error).not.toContainText("nm");
  await expect(page.getByTestId("badge-not-computed")).toBeVisible();
  await expect(page.getByTestId("control-na-range")).toContainText("0.60~1.35");
});

test("(4) 슬라이더는 0.01씩, 숫자 칸의 Shift+방향키는 0.10씩 움직인다", async ({
  page,
}) => {
  const na = page.getByTestId("control-na-input");
  await expect(na).toHaveValue("1.35");

  const thumb = page.getByTestId("control-na-slider").getByRole("slider");
  await thumb.focus();
  await thumb.press("ArrowLeft");
  await expect(na).toHaveValue("1.34");

  await na.focus();
  await na.press("Shift+ArrowDown");
  await expect(na).toHaveValue("1.24");
});

test("(5) NA를 바꾸고 거부당하고 되돌리는 동안 콘솔에 error가 없다", async ({
  page,
}) => {
  await commitNa(page, "0.8");
  await expect.poll(() => uniform(page)).toBe(true);
  await commitNa(page, "1.36");
  await expect(page.getByTestId("badge-not-computed")).toBeVisible();
  await page.getByTestId("optics-reset").click();
  await expect(page.getByTestId("badge-not-computed")).toHaveCount(0);
  await expect.poll(() => uniform(page)).toBe(false);
  expect(consoleErrors).toEqual([]);
});

const OPTIC_FIELDS = ["sigma_out", "sigma_in", "pole_angle", "na"] as const;

async function commit(page: Page, field: string, text: string) {
  const input = page.getByTestId(`control-${field}-input`);
  await input.fill(text);
  await input.press("Enter");
}

const checked = (page: Page, testId: string) =>
  expect(page.getByTestId(testId)).toHaveAttribute("aria-checked", "true");

/** 지금 통계를 읽고, `act` 뒤에 통계 글자가 달라질 때까지 기다린다. */
async function afterStatsChange(page: Page, act: () => Promise<void>) {
  const before = (await stats(page)).join("|");
  await act();
  await expect.poll(async () => (await stats(page)).join("|")).not.toBe(before);
}

test("(6) 조명 형태마다 그 형태의 컨트롤과 방향만 보인다", async ({ page }) => {
  const groups = [
    ["conventional", ["sigma_out", "na"], []],
    ["annular", ["sigma_out", "sigma_in", "na"], []],
    ["dipole", OPTIC_FIELDS, ["dipole_x", "dipole_y"]],
    ["quadrupole", OPTIC_FIELDS, ["cquad", "quasar"]],
  ] as const;
  await checked(page, "illum-annular");
  for (const [group, fields, orients] of groups) {
    const item = page.getByTestId(`illum-${group}`);
    await item.click();
    await checked(page, `illum-${group}`);
    await expect(item).toHaveAccessibleName(ko[`illum.${group}`]);
    await expect(item).toHaveAccessibleDescription(ko[`illum.${group}.desc`]);
    for (const field of OPTIC_FIELDS) {
      await expect(
        page.getByTestId(`control-${field}-slider`),
        `${group} ${field}`,
      ).toHaveCount((fields as readonly string[]).includes(field) ? 1 : 0);
    }
    await expect(page.locator("[data-testid^='orient-']")).toHaveCount(
      orients.length,
    );
    for (const id of orients) {
      await expect(page.getByTestId(`orient-${id}`)).toHaveRole("radio");
    }
    // 바깥쪽 시그마는 원형에서만 "시그마"라고 부른다.
    await expect(
      page.getByTestId("control-sigma_out-slider").getByRole("slider"),
    ).toHaveAccessibleName(
      group === "conventional" ? "시그마 슬라이더" : "바깥쪽 시그마 슬라이더",
    );
  }
});

test("(7) 밀집 L/S는 다이폴 X에서 대비가 있고 다이폴 Y에서 균일하다", async ({
  page,
}) => {
  await afterStatsChange(page, () => page.getByTestId("illum-dipole").click());
  await checked(page, "orient-dipole_x");
  expect(await uniform(page)).toBe(false);

  await page.getByTestId("orient-dipole_y").click();
  await expect.poll(() => uniform(page)).toBe(true);
  await expect(page.getByTestId("badge-not-computed")).toHaveCount(0);

  await page.getByTestId("orient-dipole_x").click();
  await expect.poll(() => uniform(page)).toBe(false);
});

test("(8) 안쪽과 바깥쪽 시그마의 관계 오류는 마지막에 만진 컨트롤 아래에 나온다", async ({
  page,
}) => {
  const outer = page.getByTestId("control-sigma_out-error");
  const inner = page.getByTestId("control-sigma_in-error");

  await commit(page, "sigma_out", "0.60");
  await expect(outer).toContainText("안쪽 시그마 0.70, 바깥쪽 시그마 0.60");
  await expect(inner).toHaveCount(0);
  await expect(page.getByTestId("badge-not-computed")).toBeVisible();

  await commit(page, "sigma_out", "0.90");
  await expect(outer).toHaveCount(0);
  await expect(page.getByTestId("badge-not-computed")).toHaveCount(0);

  await commit(page, "sigma_in", "0.90");
  await expect(inner).toContainText("안쪽 시그마 0.90, 바깥쪽 시그마 0.90");
  await expect(outer).toHaveCount(0);
  await expect(page.getByTestId("control-sigma_in-input")).toHaveAttribute(
    "aria-invalid",
    "true",
  );
});

test("(9) 해상 한계는 두 방향이 다를 때만 가로와 세로를 따로 보인다", async ({
  page,
}) => {
  const cutoff = page.getByTestId("conditions-cutoff");
  const panel = page.getByTestId("conditions-panel");
  await afterStatsChange(page, () => page.getByTestId("illum-dipole").click());
  await expect(panel).toContainText(
    "다이폴 X · σ_in 0.70 / σ_out 0.90 · 열림각 35°",
  );
  // 밀집 L/S는 x 방향으로만 반복된다.
  await expect(cutoff).toContainText(/^75\.2 nm/);
  await expect(cutoff).not.toContainText("세로");

  await page.getByTestId("preset-radio-contact_array").click();
  await expect(cutoff).toContainText("가로 75.2 nm · 세로 149.7 nm");

  // Quasar는 두 방향이 같다.
  await page.getByTestId("illum-quadrupole").click();
  await page.getByTestId("orient-quasar").click();
  await expect(cutoff).toContainText(/^83\.7 nm/);
  await expect(cutoff).not.toContainText("세로");

  await page.getByTestId("illum-conventional").click();
  await expect(panel).toContainText("원형(conventional) · σ 0.90");
});

test("(10) 묶음마다 고른 방향을 기억하고 광학 되돌리기가 형태까지 되돌린다", async ({
  page,
}) => {
  const reset = page.getByTestId("optics-reset");
  await page.getByTestId("illum-dipole").click();
  await page.getByTestId("orient-dipole_y").click();
  await page.getByTestId("illum-annular").click();
  // 형태가 기본값이어도 기억한 방향(다이폴 아이콘의 점 배치)이 남아 있어 되돌릴 수 있다.
  await expect(reset).not.toHaveAttribute("aria-disabled", "true");
  await page.getByTestId("illum-dipole").click();
  await checked(page, "orient-dipole_y");

  await commit(page, "pole_angle", "60");
  await reset.click();
  await checked(page, "illum-annular");
  await expect(reset).toHaveAttribute("aria-disabled", "true");
  await page.getByTestId("illum-dipole").click();
  await checked(page, "orient-dipole_x");
  await expect(page.getByTestId("control-pole_angle-input")).toHaveValue("35");
});

test("(11) 열림각은 nm가 아니라 도로 표시한다", async ({ page }) => {
  await page.getByTestId("illum-quadrupole").click();
  await checked(page, "orient-cquad");
  const range = page.getByTestId("control-pole_angle-range");
  await expect(range).toContainText("15~90°");
  await expect(range).not.toContainText("nm");
  const input = page.getByTestId("control-pole_angle-input");
  await expect(input).toHaveAccessibleName("극 열림각 숫자 입력, 단위 도");
  await expect(
    page.getByTestId("control-pole_angle-slider").getByRole("slider"),
  ).toHaveAccessibleName("극 열림각 슬라이더, 단위 도");

  await commit(page, "pole_angle", "100");
  const error = page.getByTestId("control-pole_angle-error");
  await expect(error).toContainText("극 열림각 100°");
  await expect(error).toContainText("15~90°");
  await expect(error).not.toContainText("nm");
});
