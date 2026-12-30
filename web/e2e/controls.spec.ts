import { expect, type Page, test } from "@playwright/test";
import { openAnalysis } from "./open";

// 치수 컨트롤과 "계산되지 않음" 표시의 e2e(성공 기준 2, 4). 각 단계는 값을 확정한 뒤
// 통계 글자가 바뀌거나 배지가 나타날 때까지 기다린다(고정 sleep 없음).

const STAT_IDS = ["stat-min", "stat-max", "stat-center"] as const;

let consoleErrors: string[] = [];

test.beforeEach(async ({ page }) => {
  consoleErrors = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(String(err)));
  await openAnalysis(page, "./");
  // 첫 유효 결과가 와서 통계가 채워질 때까지 기다린다.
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

async function commit(page: Page, field: "pitch" | "cd", text: string) {
  const input = page.getByTestId(`control-${field}-input`);
  await input.fill(text);
  await input.press("Enter");
}

const aerialCanvas = (page: Page) =>
  page.getByTestId("plot-aerial").locator("canvas").first();

test("(1) CD를 1nm 바꾸면 통계 세 값 중 적어도 하나의 글자가 바뀐다", async ({
  page,
}) => {
  const before = await stats(page);
  await commit(page, "cd", "61");
  await expect
    .poll(async () => (await stats(page)).join("|"))
    .not.toBe(before.join("|"));
  const after = await stats(page);
  expect(after.some((text, i) => text !== before[i])).toBe(true);
});

test("(2) 피치 70, CD 35는 해상 한계 아래라 최소와 최대 강도가 같다", async ({
  page,
}) => {
  await commit(page, "pitch", "70");
  await commit(page, "cd", "35");
  await expect(page.getByTestId("control-pitch-input")).toHaveValue("70");
  await expect(page.getByTestId("control-cd-input")).toHaveValue("35");
  await expect
    .poll(async () => {
      const [min, max] = (await stats(page)).map(Number.parseFloat);
      return Number.isFinite(min) && Number.isFinite(max)
        ? Math.abs(max - min)
        : Number.NaN;
    })
    .toBeLessThan(0.001);
  // 계산이 거부된 것이 아니라 계산된 균일한 결과다.
  await expect(page.getByTestId("badge-not-computed")).toHaveCount(0);
});

test("(3) CD가 피치 이상이면 문장, 배지, 흐린 히트맵, aria-invalid가 나오고 되돌리면 사라진다", async ({
  page,
}) => {
  await commit(page, "cd", "120");
  await expect(page.getByTestId("control-cd-error")).toContainText(
    "CD는 피치보다 작아야 합니다",
  );
  await expect(page.getByTestId("badge-not-computed")).toBeVisible();
  await expect(aerialCanvas(page)).toHaveCSS("opacity", "0.4");
  await expect(page.getByTestId("control-cd-input")).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  // 입력한 값은 그대로 남는다.
  await expect(page.getByTestId("control-cd-input")).toHaveValue("120");
  // 통계는 마지막 유효 값으로 남고 현재 값처럼 보이지 않는다.
  await expect(page.getByTestId("stats-stale")).toBeVisible();

  await commit(page, "cd", "60");
  await expect(page.getByTestId("badge-not-computed")).toHaveCount(0);
  await expect(page.getByTestId("control-cd-error")).toHaveCount(0);
  await expect(aerialCanvas(page)).toHaveCSS("opacity", "1");
  await expect(page.getByTestId("control-cd-input")).not.toHaveAttribute(
    "aria-invalid",
    "true",
  );
});

test("(4) CD 5는 코어가 준 허용 범위 10~800을 문장에 보인다", async ({
  page,
}) => {
  await commit(page, "cd", "5");
  const error = page.getByTestId("control-cd-error");
  await expect(error).toContainText("10");
  await expect(error).toContainText("800");
  await expect(page.getByTestId("badge-not-computed")).toBeVisible();
  await expect(page.getByTestId("control-cd-range")).toContainText("10~800");
});

test("(5) CD 칸을 비우고 Enter하면 숫자를 입력하라는 문장이 나온다", async ({
  page,
}) => {
  await commit(page, "cd", "");
  await expect(page.getByTestId("control-cd-error")).toContainText(
    "숫자를 입력해 주세요",
  );
  await expect(page.getByTestId("badge-not-computed")).toBeVisible();
  await expect(page.getByTestId("control-cd-input")).toHaveValue("");
});

test("(6) CD 슬라이더에서 ArrowRight를 누르면 숫자 칸이 1 커진다", async ({
  page,
}) => {
  const thumb = page.getByTestId("control-cd-slider").getByRole("slider");
  await expect(page.getByTestId("control-cd-input")).toHaveValue("60");
  await thumb.focus();
  await thumb.press("ArrowRight");
  await expect(page.getByTestId("control-cd-input")).toHaveValue("61");
});

test("(7) 되돌리기 버튼은 피치 120과 CD 60으로 돌아간다", async ({ page }) => {
  await commit(page, "pitch", "90");
  await commit(page, "cd", "40");
  await expect(page.getByTestId("control-pitch-input")).toHaveValue("90");
  await expect(page.getByTestId("control-cd-input")).toHaveValue("40");
  await page.getByTestId("controls-reset").click();
  await expect(page.getByTestId("control-pitch-input")).toHaveValue("120");
  await expect(page.getByTestId("control-cd-input")).toHaveValue("60");
  await expect(page.getByTestId("stat-center")).toHaveText(/\d\.\d{4}/);
});

test("(8) 값을 바꾸고 거부당하고 되돌리는 동안 콘솔에 error가 없다", async ({
  page,
}) => {
  await commit(page, "cd", "61");
  await commit(page, "cd", "5000");
  await expect(page.getByTestId("badge-not-computed")).toBeVisible();
  await commit(page, "pitch", "59");
  await expect(page.getByTestId("control-pitch-error")).toBeVisible();
  await page.getByTestId("controls-reset").click();
  await expect(page.getByTestId("badge-not-computed")).toHaveCount(0);
  // afterEach가 콘솔 error 목록이 비어 있음을 확인한다.
});

test("(9) 계산되지 않음 상태에서는 계산 정보와 타일 캡션에 마지막 유효 결과가 붙는다", async ({
  page,
}) => {
  const infoStale = page.getByTestId("compute-info-stale");
  const captionStale = page.getByTestId("tile-caption-stale");
  await expect(infoStale).toHaveCount(0);
  await expect(captionStale).toHaveCount(0);

  await commit(page, "cd", "120");
  await expect(page.getByTestId("badge-not-computed")).toBeVisible();
  const statsStale = (await page.getByTestId("stats-stale").innerText()).trim();
  await expect(infoStale).toBeVisible();
  await expect(infoStale).toHaveText(statsStale);
  await expect(captionStale).toBeVisible();
  await expect(captionStale).toHaveText(statsStale);

  await commit(page, "cd", "60");
  await expect(page.getByTestId("badge-not-computed")).toHaveCount(0);
  await expect(infoStale).toHaveCount(0);
  await expect(captionStale).toHaveCount(0);
});

test("(10) 피치 59.996은 오류 문장에 그대로 보인다", async ({ page }) => {
  await commit(page, "pitch", "59.996");
  const error = page.getByTestId("control-pitch-error");
  await expect(error).toContainText("59.996");
  await expect(error).not.toContainText("피치 60 nm");
  await expect(page.getByTestId("badge-not-computed")).toBeVisible();
});
