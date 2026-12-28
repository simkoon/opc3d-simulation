import { expect, type Page, test } from "@playwright/test";
import { ko } from "../src/i18n/ko";

// 촘촘한 컨트롤과 1280 x 720 배치의 e2e(UX-01, UX-02, UX-03). Desktop Chrome은 1280 x 720이고
// pointer: fine이다. 터치는 hasTouch와 isMobile로 만든다. 고정 sleep을 쓰지 않는다.

const PRESETS = [
  "dense_ls",
  "iso_line",
  "line_end",
  "contact_array",
  "l_shape",
] as const;

/** 워커로 보낸 메시지 수를 세는 창. */
type Probed = Window & { __posted: number };

let consoleErrors: string[] = [];

test.beforeEach(async ({ page }) => {
  consoleErrors = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(String(err)));
  await page.addInitScript(() => {
    (window as unknown as Probed).__posted = 0;
    const send = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (...args: unknown[]) {
      (window as unknown as Probed).__posted += 1;
      send.apply(this, args as Parameters<typeof send>);
    };
  });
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

const posted = (page: Page) =>
  page.evaluate(() => (window as unknown as Probed).__posted);

test("(1) 프리셋 다섯 개가 한 줄의 라디오이고 이름과 설명을 가진다", async ({
  page,
}) => {
  const tops = new Set<number>();
  for (const id of PRESETS) {
    const item = page.getByTestId(`preset-radio-${id}`);
    await expect(item).toHaveRole("radio");
    await expect(item).toHaveAccessibleName(ko[`preset.${id}.name`]);
    await expect(item).toHaveAccessibleDescription(ko[`preset.${id}.desc`]);
    const b = await box(page, `preset-radio-${id}`);
    expect(b.height, id).toBe(40);
    tops.add(b.y);
  }
  expect(tops.size).toBe(1);
});

test("(2) 마우스를 올리면 툴팁에 이름과 설명이 나온다", async ({ page }) => {
  await page.getByTestId("preset-radio-iso_line").hover();
  const tip = page.getByRole("tooltip");
  await expect(tip).toContainText(ko["preset.iso_line.name"]);
  await expect(tip).toContainText(ko["preset.iso_line.desc"]);
});

test("(3) 고른 프리셋의 이름과 톤이 아이콘 줄 아래에 글자로 남는다", async ({
  page,
}) => {
  for (const id of ["dense_ls", "contact_array"] as const) {
    await page.getByTestId(`preset-radio-${id}`).click();
    const tone = page.getByTestId(`preset-tone-${id}`);
    await expect(tone).toBeVisible();
    // 이름은 톤과 같은 줄에 있다.
    await expect(tone.locator("..")).toContainText(ko[`preset.${id}.name`]);
    const row = await box(page, `preset-radio-${id}`);
    expect((await box(page, `preset-tone-${id}`)).y).toBeGreaterThanOrEqual(
      row.y + row.height,
    );
  }
  // 고르지 않은 프리셋의 톤은 그리지 않는다.
  await expect(page.getByTestId("preset-tone-dense_ls")).toHaveCount(0);
});

test("(4) 기본값이면 두 되돌리기는 aria-disabled이고 포커스는 받으며 요청이 나가지 않는다", async ({
  page,
}) => {
  for (const id of ["controls-reset", "optics-reset"] as const) {
    const reset = page.getByTestId(id);
    await expect(reset).toHaveAttribute("aria-disabled", "true");
    await reset.focus();
    await expect(reset).toBeFocused();
    const before = await posted(page);
    // Playwright는 aria-disabled를 비활성으로 보고 기다리므로 force로 실제 클릭을 보낸다.
    await reset.click({ force: true });
    await reset.press("Enter");
    await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => done(null))),
    );
    expect(await posted(page), id).toBe(before);
  }
});

test("(5) 값을 바꾸면 그 묶음의 되돌리기만 켜지고 누르면 다시 꺼진다", async ({
  page,
}) => {
  const dims = page.getByTestId("controls-reset");
  const optics = page.getByTestId("optics-reset");
  const cd = page.getByTestId("control-cd-input");
  await cd.fill("61");
  await cd.press("Enter");
  await expect(dims).not.toHaveAttribute("aria-disabled", "true");
  await expect(optics).toHaveAttribute("aria-disabled", "true");
  await dims.click();
  await expect(cd).toHaveValue("60");
  await expect(dims).toHaveAttribute("aria-disabled", "true");
});

test("(6) 컨트롤 한 줄은 44px이고 되돌리기가 제목 줄을 늘리지 않는다", async ({
  page,
}) => {
  const pitch = await box(page, "control-pitch-slider");
  const cd = await box(page, "control-cd-slider");
  expect(cd.y - pitch.y).toBe(44);
  expect(cd.height).toBe(24);
  const input = await box(page, "control-cd-input");
  expect([input.width, input.height]).toEqual([64, 24]);
  const title = await page
    .getByTestId("controls-reset")
    .evaluate((el) => el.parentElement?.getBoundingClientRect().height);
  expect(title).toBe(20);
});

test("(7) 고정 치수는 마스크 패널의 마스크 톤 옆에 있다", async ({ page }) => {
  const tone = await box(page, "mask-tone");
  const fixed = await box(page, "fixed-dims");
  const mask = await box(page, "plot-mask");
  expect(fixed.y).toBeGreaterThanOrEqual(mask.y + mask.height);
  expect(Math.abs(fixed.y - tone.y)).toBeLessThan(1);
  expect(fixed.x).toBeGreaterThanOrEqual(tone.x + tone.width);
});

/** 누르는 요소 가운데 높이가 44px보다 낮은 것 */
async function smallTargets(page: Page): Promise<string[]> {
  return page
    .locator("button, input, a[href], [data-testid$='-slider']")
    .evaluateAll((els) =>
      els
        .map((el) => ({
          id: el.getAttribute("data-testid") ?? el.textContent ?? el.tagName,
          h: el.getBoundingClientRect().height,
        }))
        .filter((t) => t.h > 0 && t.h < 44)
        .map((t) => `${t.id}: ${t.h}`),
    );
}

test.describe("터치 390px", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });

  test("(8) 버튼, 입력, 슬라이더의 누르는 높이가 44px 이상이다", async ({
    page,
  }) => {
    await expect(page.getByTestId("control-cd-slider")).toBeVisible();
    expect(await smallTargets(page)).toEqual([]);
    expect((await box(page, "preset-radio-dense_ls")).height).toBe(48);
  });
});

test.describe("터치 1280px", () => {
  test.use({ hasTouch: true, isMobile: true });

  test("(9) 넓은 화면이라도 터치면 넉넉한 크기다", async ({ page }) => {
    await expect(page.getByTestId("control-cd-slider")).toBeVisible();
    expect(await smallTargets(page)).toEqual([]);
  });
});
