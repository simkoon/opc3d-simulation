import { expect, type Page, test } from "@playwright/test";
import { ko } from "../src/i18n/ko";
import { openAnalysis } from "./open";

// 공정 단계 띠의 e2e(D-25, UX-01, UX-02): 순서, 값, 누르면 가는 곳, 지금 보는 단계. 값은 마지막으로
// 그려진 결과의 것이라 값을 바꾼 뒤에는 칸의 글자가 바뀔 때까지 기다린다(고정 sleep 없음).

const STEPS = ["source", "mask", "pupil", "aerial", "wafer"] as const;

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

const step = (page: Page, id: (typeof STEPS)[number]) =>
  page.getByTestId(`rail-${id}`);
const current = (page: Page) =>
  page.locator("[data-testid='rail'] [aria-current='step']");
const scrollY = (page: Page) => page.evaluate(() => window.scrollY);
const overflowX = (page: Page) =>
  page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );

async function commit(page: Page, field: string, value: string) {
  const input = page.getByTestId(`control-${field}-input`);
  await input.fill(value);
  await input.press("Enter");
}

test("(1) 다섯 칸이 빛의 순서이고 처음 화면의 값을 말한다", async ({
  page,
}) => {
  const rail = page.getByTestId("rail");
  await expect(rail).toHaveAccessibleName(ko["rail.aria"]);
  expect(
    await rail
      .locator("[data-testid^='rail-']")
      .evaluateAll((els) => els.map((el) => el.getAttribute("data-testid"))),
  ).toEqual(STEPS.map((id) => `rail-${id}`));

  await expect(step(page, "source")).toHaveAccessibleName(
    "광원 환형 · σ 0.70~0.90",
  );
  await expect(step(page, "mask")).toHaveAccessibleName(
    "마스크 밀집 라인/스페이스 · 피치 120, CD 60",
  );
  await expect(step(page, "pupil")).toHaveAccessibleName(
    "퓨필 NA 1.35 · 디포커스 0 nm",
  );
  const min = await page.getByTestId("stat-min").innerText();
  const max = await page.getByTestId("stat-max").innerText();
  await expect(step(page, "aerial")).toHaveAccessibleName(
    `Aerial image 강도 ${min}~${max}`,
  );
  await expect(step(page, "wafer")).toHaveAccessibleName(
    "웨이퍼 확산 5 nm · 도즈 1.00",
  );

  // 높이 48px, 다섯 칸의 폭이 같다. 헤더 40px 바로 아래다.
  const bar = await rail.boundingBox();
  expect([bar?.y, bar?.height]).toEqual([40, 48]);
  const widths = await rail
    .locator("li")
    .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().width));
  expect(widths).toHaveLength(5);
  expect(Math.max(...widths) - Math.min(...widths)).toBeLessThanOrEqual(1);
});

test("(2) 조명, NA, 디포커스, 패턴을 바꾸면 그 칸이 따라 바뀐다", async ({
  page,
}) => {
  await page.getByTestId("illum-dipole").click();
  await expect(step(page, "source")).toContainText("다이폴 X · σ 0.70~0.90");
  await page.getByTestId("illum-conventional").click();
  await expect(step(page, "source")).toContainText("원형 · σ 0.90");
  await expect(step(page, "source")).not.toContainText("~");

  await commit(page, "na", "1.2");
  await expect(step(page, "pupil")).toContainText("NA 1.20 · 디포커스 0 nm");
  await commit(page, "defocus", "-100");
  await expect(step(page, "pupil")).toContainText(
    "NA 1.20 · 디포커스 \u2212100 nm",
  );

  await page.getByTestId("preset-radio-line_end").click();
  await expect(step(page, "mask")).toContainText(
    "라인 엔드 · CD 60, 팁 간격 100",
  );
  await page.getByTestId("preset-radio-iso_line").click();
  await expect(step(page, "mask")).toContainText("고립 라인 · CD 60");
});

test("(3) 누르면 관련 컨트롤이나 패널의 제목에 포커스가 가고 테두리가 잠깐 켜진다", async ({
  page,
}) => {
  const cases = [
    {
      id: "source",
      focus: page.getByTestId("illum-annular"),
      flashed: ["#illumination-group", "#pupil-panel"],
    },
    {
      id: "mask",
      focus: page.locator("#mask-title"),
      flashed: ["#mask-panel", "#preset-group"],
    },
    {
      id: "aerial",
      focus: page.locator("#aerial-title"),
      flashed: ["#aerial-panel"],
    },
  ] as const;
  for (const { id, focus, flashed } of cases) {
    await step(page, id).click();
    await expect(focus, id).toBeFocused();
    await expect(current(page)).toHaveAttribute("data-testid", `rail-${id}`);
    for (const selector of flashed) {
      await expect(page.locator(selector)).toHaveAttribute("data-flash", "");
    }
    // 이미 다 보이는 영역이면 움직이지 않는다.
    expect(await scrollY(page), id).toBe(0);
  }
  // 1.2초 뒤에 꺼진다.
  await expect(page.locator("[data-flash]")).toHaveCount(0);

  await step(page, "pupil").click();
  await expect(page.locator("#pupil-title")).toBeFocused();
  await expect(page.locator("#pupil-panel")).toBeInViewport({ ratio: 1 });
  expect(await scrollY(page)).toBeGreaterThan(0);
  await expect(current(page)).toHaveAttribute("data-testid", "rail-pupil");
});

test("(4) 웨이퍼는 버튼이고 누르면 aerial 패널의 컨투어 범례로 간다", async ({
  page,
}) => {
  const wafer = step(page, "wafer");
  await expect(wafer).toHaveRole("button");
  await expect(page.getByTestId("rail").getByRole("button")).toHaveCount(5);
  // 유효한 결과가 있으면 광축이 웨이퍼까지 켜진다.
  for (const id of STEPS) {
    await expect(step(page, id).locator("[data-lit]")).toHaveAttribute(
      "data-lit",
      "true",
    );
  }

  await page.getByTestId("app-title").click();
  const reached: string[] = [];
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press("Tab");
    reached.push(
      await page.evaluate(
        () =>
          document.activeElement
            ?.closest("[data-testid]")
            ?.getAttribute("data-testid") ?? "",
      ),
    );
  }
  const first = reached.indexOf("rail-source");
  // 헤더 다음, 프리셋 앞에 다섯 칸이 차례로 온다.
  expect(reached.slice(first, first + 6)).toEqual([
    ...STEPS.map((id) => `rail-${id}`),
    "preset-radio-dense_ls",
  ]);

  await page.evaluate(() => window.scrollTo(0, 0));
  await wafer.click();
  await expect(page.getByTestId("contour-key")).toBeFocused();
  await expect(current(page)).toHaveAttribute("data-testid", "rail-wafer");
  for (const selector of ["#aerial-panel", "#cutline-panel", "#resist-group"]) {
    await expect(page.locator(selector)).toHaveAttribute("data-flash", "");
  }
  await expect(page.locator("#aerial-panel")).toBeInViewport({ ratio: 1 });
  // 1.2초 뒤에 꺼진다.
  await expect(page.locator("[data-flash]")).toHaveCount(0);

  // 확산 길이와 컨투어 범례는 웨이퍼이고 도즈는 Aerial image다.
  await page.getByTestId("control-dose-input").focus();
  await expect(current(page)).toHaveAttribute("data-testid", "rail-aerial");
  await page.getByTestId("control-diffusion-input").focus();
  await expect(current(page)).toHaveAttribute("data-testid", "rail-wafer");
  await page.getByTestId("control-dose-input").focus();
  await page.getByTestId("contour-key").focus();
  await expect(current(page)).toHaveAttribute("data-testid", "rail-wafer");

  await step(page, "mask").focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#mask-title")).toBeFocused();
});

test("(5) 지금 보는 단계는 늘 하나이고 포커스가 간 영역을 따른다", async ({
  page,
}) => {
  const expectCurrent = async (id: string) => {
    await expect(current(page)).toHaveCount(1);
    await expect(current(page)).toHaveAttribute("data-testid", `rail-${id}`);
  };
  await expectCurrent("aerial");
  await page.getByTestId("control-na-input").focus();
  await expectCurrent("pupil");
  await page.getByTestId("control-cd-input").focus();
  await expectCurrent("mask");
  await page.getByTestId("illum-annular").focus();
  await expectCurrent("source");
  await page.getByTestId("control-dose-input").focus();
  await expectCurrent("aerial");
  await page.getByTestId("control-sigma_in-input").focus();
  await expectCurrent("source");
  await page.getByTestId("plot-interact-mask").focus();
  await expectCurrent("mask");
  await page.getByTestId("view-roi").focus();
  await expectCurrent("aerial");
  await page.getByTestId("preset-radio-dense_ls").focus();
  await expectCurrent("mask");
  await page.getByTestId("control-defocus-input").focus();
  await expectCurrent("pupil");
  await page.getByTestId("plot-cutline").focus();
  await expectCurrent("aerial");
});

test("(6) 계산되지 않으면 Aerial image 칸이 그 말을 하고 나머지는 마지막 값이다", async ({
  page,
}) => {
  await commit(page, "cd", "200");
  await expect(step(page, "aerial")).toHaveAccessibleName(
    `Aerial image ${ko["status.not_computed"]}`,
  );
  // 빛은 퓨필까지만 닿았다.
  const lit = (id: (typeof STEPS)[number]) =>
    step(page, id).locator("[data-lit]");
  await expect(lit("aerial")).toHaveAttribute("data-lit", "false");
  await expect(lit("wafer")).toHaveAttribute("data-lit", "false");
  await expect(step(page, "wafer")).toHaveAccessibleName(
    `웨이퍼 ${ko["status.not_computed"]}`,
  );
  await expect(lit("pupil")).toHaveAttribute("data-lit", "true");
  await expect(step(page, "mask")).toContainText("피치 120, CD 60");
  await commit(page, "cd", "50");
  await expect(step(page, "aerial")).toContainText(/강도 \d\.\d{4}~\d\.\d{4}/);
  await expect(lit("aerial")).toHaveAttribute("data-lit", "true");
  await expect(lit("wafer")).toHaveAttribute("data-lit", "true");
  await expect(step(page, "mask")).toContainText("피치 120, CD 50");
});

test("(7) 899px 이하에서는 이름만 보이고 값은 접근 가능한 이름에 남는다", async ({
  page,
}) => {
  for (const width of [899, 390, 360]) {
    await page.setViewportSize({ width, height: 800 });
    const value = step(page, "source").getByText("환형 · σ 0.70~0.90");
    const box = await value.boundingBox();
    expect(box?.width, `${width}px`).toBeLessThanOrEqual(1);
    await expect(step(page, "source")).toHaveAccessibleName(
      "광원 환형 · σ 0.70~0.90",
    );
    const wafer = step(page, "wafer").getByText("확산 5 nm · 도즈 1.00");
    expect(
      (await wafer.boundingBox())?.width,
      `${width}px`,
    ).toBeLessThanOrEqual(1);
    await expect(step(page, "wafer")).toHaveAccessibleName(
      "웨이퍼 확산 5 nm · 도즈 1.00",
    );
    expect((await page.getByTestId("rail").boundingBox())?.height).toBe(48);
    expect(await overflowX(page), `${width}px`).toBeLessThanOrEqual(0);
  }
  await page.setViewportSize({ width: 900, height: 800 });
  expect(
    (await step(page, "source").getByText("환형").boundingBox())?.width,
  ).toBeGreaterThan(20);
});

test.describe("엔진을 불러오지 못한 화면", () => {
  test("(8) 다섯 버튼은 aria-disabled이고 값은 —이며 눌러도 아무 일이 없다", async ({
    page,
  }) => {
    await page.route("**/*.wasm", (route) => route.abort());
    await page.reload();
    await expect(page.getByTestId("engine-error")).toBeVisible();
    for (const id of STEPS) {
      await expect(step(page, id)).toHaveAttribute("aria-disabled", "true");
      await expect(step(page, id)).toContainText("—");
    }
    await step(page, "source").click({ force: true });
    await expect(step(page, "source")).toBeFocused();
    await expect(current(page)).toHaveAttribute("data-testid", "rail-aerial");
    // 막은 요청이 남긴 콘솔 오류는 이 검사의 대상이 아니다.
    consoleErrors.length = 0;
  });
});
