import { expect, type Page, test } from "@playwright/test";
import { ko } from "../src/i18n/ko";
import { AERIAL_DISPLAY_MAX } from "../src/render/lut";
import { openAnalysis } from "./open";

// 색 범위를 넘는 강도의 표시(P-01, D-02, D-25). 색 범위는 바꾸지 않고 범례, 통계, 그래프가 넘었다는
// 것을 함께 말한다. 넘는 조건과 넘지 않는 조건을 모두 본다(T-02-16). 히트맵의 색 번호는
// render/lut.test.ts가 지킨다.

const CEILING = AERIAL_DISPLAY_MAX.toFixed(1);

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

const statMax = async (page: Page) =>
  Number(await page.getByTestId("stat-max").innerText());

async function commit(page: Page, field: string, value: string) {
  const input = page.getByTestId(`control-${field}-input`);
  await input.fill(value);
  await input.press("Enter");
}

/** 큰 콘택을 좁은 원형 조명으로 비춘다. 구멍 가장자리의 되울림이 색 범위를 넘는다. */
async function overRange(page: Page) {
  await page.getByTestId("preset-radio-contact_array").click();
  await commit(page, "pitch", "1000");
  await commit(page, "cd", "590");
  await page.getByTestId("illum-conventional").click();
  await commit(page, "sigma_out", "0.3");
  await expect(page.getByTestId("legend-over-label")).toHaveAttribute(
    "data-over",
    "true",
  );
  await expect(page.getByTestId("result-status")).toHaveAttribute(
    "data-quality",
    "final",
  );
}

test("(1) 처음 화면: 상한 아래에 이상이 붙고 넘었다는 표시는 없다", async ({
  page,
}) => {
  expect(await statMax(page)).toBeLessThanOrEqual(AERIAL_DISPLAY_MAX);
  const max = page.getByTestId("legend-max-label");
  const over = page.getByTestId("legend-over-label");
  await expect(max).toHaveText(CEILING);
  await expect(over).toHaveText(ko["legend.aerial.over"]);
  await expect(over).toHaveAttribute("data-over", "false");
  await expect(over.locator("svg")).toHaveCount(0);
  await expect(page.getByTestId("legend-aerial")).toContainText(
    ko["legend.aerial.over_sr"]({ max: CEILING }),
  );
  // 숫자 바로 아래에 붙어 "1.2 이상"으로 읽히고, 다음 눈금(1.0)에 닿지 않는다.
  const a = await max.boundingBox();
  const b = await over.boundingBox();
  const one = await page
    .getByTestId("legend-aerial")
    .locator('[tabindex="0"]')
    .boundingBox();
  if (!a || !b || !one) throw new Error("범례의 위치를 알 수 없다");
  expect(b.y).toBeGreaterThanOrEqual(a.y + a.height - 1);
  expect(b.y - (a.y + a.height)).toBeLessThanOrEqual(2);
  expect(b.y + b.height).toBeLessThanOrEqual(one.y);
  await expect(page.getByTestId("stats-over")).toHaveCount(0);
  await expect(page.getByTestId("plot-cutline-over")).toHaveCount(0);
});

test("(2) 넘는 조건: 범례와 통계가 말하고 최댓값은 잘리지 않은 숫자다", async ({
  page,
}) => {
  await overRange(page);
  const max = await statMax(page);
  console.log(`over-range stat-max=${max}`);
  expect(max).toBeGreaterThan(AERIAL_DISPLAY_MAX);
  await expect(page.getByTestId("stats-over")).toHaveText(
    ko["stats.over"]({ max: CEILING }),
  );
  await expect(page.getByTestId("legend-max-label")).toHaveText(CEILING);
  const over = page.getByTestId("legend-over-label");
  // 색만이 아니라 삼각형과 굵기가 함께 말한다.
  await expect(over.locator("svg")).toHaveCount(1);
  await expect(over).toHaveCSS("font-weight", "600");
  await expect(over).toContainText(ko["legend.aerial.over"]);
  // 범례 안에서 포커스를 받는 것은 여전히 1.0 눈금 하나다.
  await expect(
    page.getByTestId("legend-aerial").locator('[tabindex="0"]'),
  ).toHaveCount(1);
  // 범례 열을 벗어나지 않는다.
  const label = await over.boundingBox();
  const legend = await page.getByTestId("legend-aerial").boundingBox();
  if (!label || !legend) throw new Error("범례의 위치를 알 수 없다");
  expect(label.x + label.width).toBeLessThanOrEqual(legend.x + legend.width);
});

test("(3) 넘는 구간은 그래프의 위쪽 테두리에 표시되고 곡선의 축은 그대로다", async ({
  page,
}) => {
  await overRange(page);
  const plot = page.getByTestId("plot-cutline");
  const marks = page.getByTestId("plot-cutline-over");
  // 표시는 통계가 아니라 그 컷라인의 값을 따른다. 이 조건에서 y = 0 컷라인의 최댓값은 1.17이라
  // 영상 어딘가가 색 범위를 넘어도 그래프에는 표시가 없다. y = 200에서는 1.29까지 오른다.
  await expect(marks).toHaveCount(0);
  const position = page.getByTestId("cutline-position-input");
  await position.fill("200");
  await position.press("Enter");
  await expect(marks.first()).toBeAttached();
  await expect(marks.first().locator("line")).toHaveAttribute("y1", "0%");
  await expect(plot).toContainText(`${CEILING} ${ko["legend.aerial.over"]}`);
  await expect(marks.first().locator("line")).toHaveCSS("stroke-width", "2px");
  // 구간은 플롯 안에 있다.
  const spans = await marks
    .locator("line")
    .evaluateAll((els) =>
      els.map((el) => [
        Number.parseFloat(el.getAttribute("x1") ?? ""),
        Number.parseFloat(el.getAttribute("x2") ?? ""),
      ]),
    );
  for (const [from, to] of spans) {
    expect(from).toBeGreaterThanOrEqual(0);
    expect(to).toBeLessThanOrEqual(100);
    expect(to).toBeGreaterThan(from);
  }

  // 표시는 결과를 따라간다. 넘지 않는 값으로 돌아오면 셋 다 사라진다.
  await page.getByTestId("preset-radio-dense_ls").click();
  await expect(page.getByTestId("legend-over-label")).toHaveAttribute(
    "data-over",
    "false",
  );
  await expect(marks).toHaveCount(0);
  await expect(page.getByTestId("stats-over")).toHaveCount(0);
});
