import { expect, type Page, test } from "@playwright/test";
import { ko } from "../src/i18n/ko";

// 퓨필 뷰의 e2e(IMG-05, IMG-01, IMG-02, D-24). 값을 바꾼 뒤에는 화면의 글자나 속성이 바뀔 때까지
// 기다린다(고정 sleep 없음). 통과 비율의 정확도는 코어의 orders 테스트가 닫힌 식으로 본다.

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

const order = (page: Page, m: number, n = 0) =>
  page.getByTestId(`pupil-order-${m}-${n}`);
const allOrders = (page: Page) => page.locator("[data-testid^='pupil-order-']");
const lines = (page: Page) => page.getByTestId("pupil-orders");
const view = (page: Page) => page.getByTestId("pupil-view");
const naRadius = async (page: Page) =>
  Number(await page.getByTestId("pupil-na-circle").getAttribute("r"));

async function commit(page: Page, field: string, value: string) {
  const input = page.getByTestId(`control-${field}-input`);
  await input.fill(value);
  await input.press("Enter");
}

async function statTexts(page: Page): Promise<string[]> {
  return Promise.all(
    ["stat-min", "stat-max", "stat-center"].map(async (id) =>
      (await page.getByTestId(id).innerText()).trim(),
    ),
  );
}

test("(1) 밀집 L/S: ±1차는 일부만 통과하고 그림과 글자로 읽는다", async ({
  page,
}) => {
  await expect(order(page, 0)).toHaveAttribute("data-pass", "full");
  await expect(order(page, 1)).toHaveAttribute("data-pass", "partial");
  await expect(order(page, -1)).toHaveAttribute("data-pass", "partial");
  // 선폭이 피치의 절반이면 2차는 없다. 3차는 렌즈 밖이다.
  await expect(order(page, 2)).toHaveCount(0);
  await expect(order(page, 3)).toHaveAttribute("data-pass", "blocked");
  await expect(lines(page)).toContainText("0차 100% 통과");
  await expect(lines(page)).toContainText(/±1차 31\.\d% 통과/);
  await expect(lines(page)).toContainText("±3차 0% 통과");
  await expect(view(page)).toContainText("+1차");
  await expect(view(page)).toContainText("\u22121차");
  await expect(view(page)).toContainText("NA 1.35");

  const picture = view(page).getByRole("img");
  await expect(picture).toHaveAccessibleName("퓨필 뷰. 조명 환형, NA 1.35.");
  await expect(picture).toHaveAccessibleDescription(
    new RegExp(`31\\.\\d% 통과.*${ko["pupil.caption"].slice(0, 10)}`),
  );
  await expect(page.locator("#pupil-title")).toHaveText(
    ko["panel.pupil.title"],
  );
  await expect(page.getByText(ko["panel.pupil.subtitle"])).toBeVisible();
  expect((await view(page).boundingBox())?.height).toBe(196);
  await expect(view(page).locator("[tabindex]")).toHaveCount(0);
  await expect(page.locator("table")).toHaveCount(0);
});

test("(2) 피치 70은 0차만 통과해 그 이유가 글로 나오고 80이면 사라진다", async ({
  page,
}) => {
  await commit(page, "cd", "35");
  await commit(page, "pitch", "70");
  await expect(lines(page)).toHaveText(ko["pupil.only_zero"]);
  await expect(order(page, 0)).toHaveAttribute("data-pass", "full");
  await expect(order(page, 1)).toHaveAttribute("data-pass", "blocked");
  const count = await allOrders(page).count();
  expect(count).toBeGreaterThan(2);
  await expect(
    page.locator("[data-testid^='pupil-order-'][data-pass='blocked']"),
  ).toHaveCount(count - 1);

  await commit(page, "pitch", "80");
  await expect(order(page, 1)).toHaveAttribute("data-pass", "partial");
  await expect(lines(page)).not.toContainText(ko["pupil.only_zero"]);
  await expect(lines(page)).toContainText(/±1차 4\.\d% 통과/);
});

test("(3) 조명 형태를 바꾸면 광원 모양과 통계가 바뀐다", async ({ page }) => {
  const sources = view(page).getByTestId("pupil-source");
  await expect(sources).toHaveCount(1);
  let before = await statTexts(page);
  const shapes: [string, number][] = [
    ["conventional", 1],
    ["annular", 1],
    ["dipole", 2],
    ["quadrupole", 4],
  ];
  for (const [group, count] of shapes) {
    const shape = await view(page).innerHTML();
    await page.getByTestId(`illum-${group}`).click();
    await expect.poll(() => statTexts(page)).not.toEqual(before);
    await expect(sources).toHaveCount(count);
    await expect.poll(() => view(page).innerHTML()).not.toBe(shape);
    before = await statTexts(page);
  }
});

test("(4) 반복되지 않는 세 패턴은 차수 없이 이어진 스펙트럼을 보인다", async ({
  page,
}) => {
  for (const preset of ["iso_line", "line_end", "l_shape"]) {
    await page.getByTestId(`preset-radio-${preset}`).click();
    await expect(lines(page)).toHaveText(ko["pupil.continuous"]);
    await expect(allOrders(page)).toHaveCount(0);
    await expect(
      page.getByText(ko["panel.pupil.subtitle_continuous"]),
    ).toBeVisible();
    await expect(page.getByText(ko["pupil.caption_continuous"])).toBeVisible();
    await expect(view(page)).toContainText(ko["pupil.background"]);
    await expect(view(page)).not.toContainText("1차");
    await expect(view(page).getByTestId("pupil-source")).toHaveCount(1);
    // 고립 라인은 빛이 가로축에만 있어 12px 띠 한 줄이다.
    const canvas = view(page).locator("canvas");
    const rows = preset === "iso_line" ? "1" : "197";
    await expect(canvas).toHaveAttribute("height", rows);
    expect((await canvas.boundingBox())?.height).toBe(
      preset === "iso_line" ? 12 : 197,
    );
    const lit = await canvas.evaluate((el) => {
      const c = el as HTMLCanvasElement;
      const data = c.getContext("2d")?.getImageData(0, 0, c.width, c.height);
      return data?.data.filter((v, i) => i % 4 === 3 && v > 0).length ?? 0;
    });
    expect(lit, preset).toBeGreaterThan(100);
  }
});

test("(5) 파장과 굴절률은 고정 상수로 늘 보이고 입력이 아니다", async ({
  page,
}) => {
  const constants = page.getByTestId("pupil-constants");
  await expect(constants).toContainText("193");
  await expect(constants).toContainText("1.44");
  await expect(constants.locator("input")).toHaveCount(0);
  await page.getByTestId("preset-radio-l_shape").click();
  await expect(constants).toContainText("193");
  await expect(constants).toContainText("1.44");
});

test("(6) NA를 낮추면 원은 작아지고 차수의 자리는 그대로다", async ({
  page,
}) => {
  expect(await naRadius(page)).toBeCloseTo(1.35 * 48, 6);
  const at = await order(page, 1).getAttribute("transform");
  await commit(page, "na", "0.6");
  await expect.poll(() => naRadius(page)).toBeCloseTo(0.6 * 48, 6);
  await expect(order(page, 1)).toHaveAttribute("transform", at ?? "");
  await expect(order(page, 1)).toHaveAttribute("data-pass", "blocked");
  await expect(lines(page)).toHaveText(ko["pupil.only_zero"]);
});

test("(7) 계산되지 않으면 그림이 흐려지고, 도즈는 그림을 바꾸지 않는다", async ({
  page,
}) => {
  await expect(view(page)).toHaveCSS("opacity", "1");
  const drawn = await view(page).innerHTML();
  const hint = await page.getByTestId("threshold-explain").innerText();
  await commit(page, "dose", "1.2");
  await expect(page.getByTestId("threshold-explain")).not.toHaveText(hint);
  expect(await view(page).innerHTML()).toBe(drawn);

  await commit(page, "cd", "200");
  await expect(page.getByTestId("badge-not-computed")).toBeVisible();
  await expect(view(page)).toHaveCSS("opacity", "0.4");
  // 흐려진 그림은 마지막 유효 결과의 것 그대로다.
  await expect(order(page, 1)).toHaveAttribute("data-pass", "partial");
});

test("(8) 콘택은 두 방향의 차수를 따로 읽고, 촘촘하면 점을 묶어 그린다", async ({
  page,
}) => {
  await page.getByTestId("preset-radio-contact_array").click();
  await expect(order(page, 0, 1)).toBeAttached();
  await expect(lines(page)).toContainText(/\(±1, 0\)차 [\d.]+% 통과/);
  await expect(lines(page)).toContainText(/\(0, ±1\)차 [\d.]+% 통과/);
  await expect(lines(page)).toContainText(/\(±1, ±1\)차 [\d.]+% 통과/);

  await commit(page, "pitch", "1000");
  // 간격이 12px보다 좁으면 상태마다 path 하나다. 차수마다의 요소가 없다.
  await expect(allOrders(page)).toHaveCount(0);
  await expect(view(page).locator("[data-dots]")).toHaveCount(3);
  await expect(lines(page)).toContainText("(±1, 0)차 100% 통과");
});
