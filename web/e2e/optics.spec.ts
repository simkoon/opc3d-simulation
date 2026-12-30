import { expect, type Page, test } from "@playwright/test";
import { ko } from "../src/i18n/ko";
import { openAnalysis } from "./open";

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
  await openAnalysis(page, "./");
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

const OPTIC_FIELDS = [
  "sigma_out",
  "sigma_in",
  "pole_angle",
  "na",
  "defocus",
] as const;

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
    ["conventional", ["sigma_out", "na", "defocus"], []],
    ["annular", ["sigma_out", "sigma_in", "na", "defocus"], []],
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
  await expect(outer).toContainText(
    "안쪽 시그마 0.70, 바깥쪽 시그마 0.60: 안쪽이 바깥쪽보다 0.01 이상 작아야 합니다.",
  );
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

test("(8a) 두 시그마의 차는 한 칸(0.01)까지 받아들이고, 링크로 온 더 작은 차는 같은 문장으로 거부한다", async ({
  page,
}) => {
  await afterStatsChange(page, () => commit(page, "sigma_in", "0.89"));
  await expect(page.getByTestId("control-sigma_in-error")).toHaveCount(0);
  await expect(page.getByTestId("badge-not-computed")).toHaveCount(0);

  await openAnalysis(
    page,
    "./?v=1&p=iso_line&cd=60&src=annular&sin=0.89&sout=0.895&na=1.35&z=0&dose=1&view=roi",
  );
  await expect(page.getByTestId("control-sigma_in-error")).toContainText(
    "안쪽 시그마 0.89, 바깥쪽 시그마 0.895: 안쪽이 바깥쪽보다 0.01 이상 작아야 합니다.",
  );
  await expect(page.getByTestId("link-notice")).toContainText(
    ko["link.invalid"],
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

const MINUS = "\u2212";

test("(12) 고립 라인은 디포커스 0과 200에서 중심 강도가 다르고 되돌리면 처음 값이다", async ({
  page,
}) => {
  await afterStatsChange(page, () =>
    page.getByTestId("preset-radio-iso_line").click(),
  );
  const center = page.getByTestId("stat-center");
  const focused = await center.innerText();

  await commit(page, "defocus", "200");
  await expect(center).not.toHaveText(focused);
  const blurred = await center.innerText();
  // 초점에서 벗어나면 크롬 선 가운데가 밝아지고 대비가 준다.
  expect(Number(blurred)).toBeGreaterThan(Number(focused));
  await expect(page.getByTestId("conditions-panel")).toContainText("200 nm");

  await page.getByTestId("optics-reset").click();
  await expect(page.getByTestId("control-defocus-input")).toHaveValue("0");
  await expect(center).toHaveText(focused);
});

test("(13) 파장 193 nm와 굴절률 1.44는 조건 패널의 고정 값이고 입력이 없다", async ({
  page,
}) => {
  const panel = page.getByTestId("conditions-panel");
  await expect(panel).toContainText("193 nm");
  await expect(panel).toContainText(ko["conditions.n"]);
  await expect(panel).toContainText("1.44 (고정)");
  await expect(panel.locator("input, button, [role=slider]")).toHaveCount(0);
});

test("(14) 음수 디포커스는 U+2212로 보이고 다시 고쳐도 같은 값으로 읽힌다", async ({
  page,
}) => {
  const input = page.getByTestId("control-defocus-input");
  const range = page.getByTestId("control-defocus-range");
  await expect(range).toHaveText(`허용 범위 ${MINUS}200~200 nm`);
  // 숫자 전용 키패드에는 빼기 키가 없어 음수를 받는 칸은 글자 키패드를 쓴다.
  await expect(input).toHaveAttribute("inputmode", "text");
  await expect(page.getByTestId("control-na-input")).toHaveAttribute(
    "inputmode",
    "decimal",
  );

  const panel = page.getByTestId("conditions-panel");
  await afterStatsChange(page, () => commit(page, "defocus", "-120"));
  await expect(input).toHaveValue(`${MINUS}120`);
  await expect(panel).toContainText(`${MINUS}120 nm`);
  await input.press("Enter");
  await expect(input).toHaveValue(`${MINUS}120`);
  await input.press("ArrowUp");
  await expect(input).toHaveValue(`${MINUS}119`);
  await input.press("Shift+ArrowDown");
  await expect(input).toHaveValue(`${MINUS}129`);
});

test("(15) 디포커스 슬라이더는 1 nm씩 음수 쪽 끝까지 움직인다", async ({
  page,
}) => {
  const input = page.getByTestId("control-defocus-input");
  const thumb = page.getByTestId("control-defocus-slider").getByRole("slider");
  await thumb.focus();
  await thumb.press("ArrowLeft");
  await expect(input).toHaveValue(`${MINUS}1`);
  await thumb.press("Shift+ArrowLeft");
  await expect(input).toHaveValue(`${MINUS}11`);
  await thumb.press("Home");
  await expect(input).toHaveValue(`${MINUS}200`);
  await expect(thumb).toHaveAttribute("aria-valuenow", "-200");
  await thumb.press("End");
  await expect(input).toHaveValue("200");
  await expect(page.getByTestId("badge-not-computed")).toHaveCount(0);
});

test("(16) 범위 밖 디포커스는 이유를 적고 계산하지 않는다", async ({
  page,
}) => {
  const before = await stats(page);
  await commit(page, "defocus", "-201");
  const error = page.getByTestId("control-defocus-error");
  await expect(error).toContainText(`디포커스 ${MINUS}201 nm`);
  await expect(error).toContainText(`${MINUS}200~200 nm`);
  await expect(page.getByTestId("badge-not-computed")).toBeVisible();
  expect(await stats(page)).toEqual(before);
});

test("(17) 0을 걸치는 슬라이더는 0에서 썸까지 채우고 0에 표시를 둔다", async ({
  page,
}) => {
  const slider = page.getByTestId("control-defocus-slider");
  const fill = page.getByTestId("control-defocus-fill");
  const mark = page.getByTestId("control-defocus-zero");
  /** 트랙 폭에 대한 채움의 왼쪽과 오른쪽 끝(0~1) */
  const span = () =>
    fill.evaluate((el) => {
      const track = (el.parentElement as Element).getBoundingClientRect();
      const own = el.getBoundingClientRect();
      const at = (x: number) =>
        Math.round(((x - track.left) / track.width) * 100) / 100;
      return [at(own.left), at(own.right)];
    });

  await expect(mark).toBeVisible();
  const track = await mark.evaluate((el) => {
    const t = (el.parentElement as Element).getBoundingClientRect();
    const m = el.getBoundingClientRect();
    return (m.left + m.width / 2 - t.left) / t.width;
  });
  expect(track).toBeCloseTo(0.5, 2);
  expect(await span()).toEqual([0.5, 0.5]);

  await commit(page, "defocus", "100");
  await expect.poll(span).toEqual([0.5, 0.75]);
  await commit(page, "defocus", "-100");
  await expect.poll(span).toEqual([0.25, 0.5]);
  // 방향키와 포인터는 그대로다.
  await slider.getByRole("slider").press("ArrowRight");
  await expect(page.getByTestId("control-defocus-input")).toHaveValue(
    `${MINUS}99`,
  );
  const b = await slider.boundingBox();
  if (!b) throw new Error("슬라이더의 위치를 알 수 없다");
  await page.mouse.click(b.x + b.width - 2, b.y + b.height / 2);
  await expect.poll(async () => (await span())[0]).toBe(0.5);
  await expect.poll(async () => (await span())[1]).toBeGreaterThan(0.95);

  // 0에서 시작하지 않는 범위에는 0 표시가 없다.
  await expect(page.getByTestId("control-na-zero")).toHaveCount(0);

  await page.emulateMedia({ forcedColors: "active" });
  const canvas = await page.evaluate(
    () => getComputedStyle(document.body).backgroundColor,
  );
  for (const part of [fill, mark]) {
    await expect(part).not.toHaveCSS("background-color", canvas);
  }
});
