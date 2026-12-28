import { expect, type Page, test } from "@playwright/test";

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
