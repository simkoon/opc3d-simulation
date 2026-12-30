import { expect, type Locator, type Page, test } from "@playwright/test";
import { ko } from "../src/i18n/ko";
import { openAnalysis } from "./open";

// 첫 화면인 3D 장면과 2D 분석으로의 전환(D-26, D-29, SCN-01). 소프트웨어 GL에서도 돈다. 화질 단계는
// 단정하지 않고, 전환은 시간이 아니라 `data-camera="idle"`을 기다린다.

let consoleErrors: string[] = [];

test.beforeEach(async ({ page }) => {
  consoleErrors = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(String(err)));
});

test.afterEach(() => {
  expect(consoleErrors).toEqual([]);
});

const scene = (page: Page) => page.getByTestId("scene");
const sceneCanvas = (page: Page) => scene(page).locator("canvas");

/** 첫 프레임이 그려질 때까지 기다린다. */
async function idle(page: Page) {
  await expect(scene(page)).toHaveAttribute("data-camera", "idle");
}

const param = (page: Page, key: string) =>
  new URL(page.url()).searchParams.get(key);

/**
 * 화면에 실제로 보이는 픽셀을 읽는다. WebGL의 그림 버퍼는 합성 뒤에 비워질 수 있어, 요소를 찍은
 * PNG를 페이지 안에서 풀어 센다. `painted`는 바탕(page 토큰) 색이 아닌 픽셀의 비율이다.
 */
async function readPixels(page: Page, canvas: Locator) {
  const png = (await canvas.screenshot()).toString("base64");
  return page.evaluate(async (png) => {
    const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
    const bitmap = await createImageBitmap(
      new Blob([bytes], { type: "image/png" }),
    );
    const target = document.createElement("canvas");
    target.width = bitmap.width;
    target.height = bitmap.height;
    const ctx = target.getContext("2d");
    if (!ctx) throw new Error("2d context가 없다");
    ctx.drawImage(bitmap, 0, 0);
    const { data } = ctx.getImageData(0, 0, target.width, target.height);
    const hex = getComputedStyle(document.documentElement)
      .getPropertyValue("--color-page")
      .trim();
    ctx.fillStyle = hex;
    ctx.fillRect(0, 0, 1, 1);
    const background = ctx.getImageData(0, 0, 1, 1).data;
    const isBackground = (i: number) =>
      [0, 1, 2].every((k) => Math.abs(data[i + k] - background[k]) <= 2);
    let painted = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (!isBackground(i)) painted += 1;
    }
    return {
      painted: painted / (data.length / 4),
      // 왼쪽 위 모서리에서 조금 안쪽. 바닥이 닿지 않는 자리다.
      cornerIsBackground: isBackground(4 * (target.width * 4 + 4)),
    };
  }, png);
}

test("(1) 맨 주소는 3D 장면으로 열리고 바닥을 실제로 그린다", async ({
  page,
}) => {
  await page.goto("./");

  await expect(scene(page)).toBeVisible();
  await expect(scene(page)).toHaveAccessibleName(ko["scene.aria"]);
  await idle(page);
  const box = await sceneCanvas(page).boundingBox();
  expect(box?.width).toBeGreaterThan(0);
  expect(box?.height).toBeGreaterThan(0);
  await expect(scene(page)).toHaveAttribute("data-level", "machine");
  await expect(scene(page)).toHaveAttribute("data-at", "overview");
  await expect(scene(page)).toHaveAttribute("data-show", "light");
  await expect(scene(page)).toHaveAttribute("data-section", "0");
  await expect(page.getByTestId("plot-aerial")).toHaveCount(0);

  // canvas가 있는 것으로는 모자라다. 바탕과 다른 픽셀(바닥 평판)이 화면에 있어야 한다.
  const pixels = await readPixels(page, sceneCanvas(page));
  expect(pixels.cornerIsBackground).toBe(true);
  expect(pixels.painted).toBeGreaterThan(0.1);
  expect(pixels.painted).toBeLessThan(0.9);
});

test("(1b) 1280 x 720의 기본 구성에서 3D 화면은 페이지 스크롤이 없다", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto("./");
  await idle(page);
  await expect(page.getByTestId("rail-aerial")).toContainText(/\d\.\d{4}/);
  expect(
    await page.evaluate(() => {
      const root = document.documentElement;
      return root.scrollHeight - root.clientHeight;
    }),
  ).toBe(0);
  // 장면 상자의 높이는 100dvh - 176px다.
  expect((await scene(page).boundingBox())?.height).toBe(544);
});

test("(2) 2D 분석으로 갔다가 돌아오고 주소가 따라간다", async ({ page }) => {
  await page.goto("./");
  await idle(page);
  // 첫 최종 결과가 주소에 쓰인 뒤에 누른다.
  await expect.poll(() => param(page, "p")).toBe("dense_ls");
  expect(param(page, "screen")).toBeNull();

  await page.getByTestId("screen-2d").click();
  await expect(page.getByTestId("plot-mask")).toBeVisible();
  await expect(page.getByTestId("plot-aerial")).toBeVisible();
  await expect(page.getByTestId("pupil-view")).toBeVisible();
  await expect(page.locator("main canvas").first()).toBeVisible();
  await expect(scene(page)).toHaveCount(0);
  await expect(page.getByTestId("screen-2d")).toBeFocused();
  await expect.poll(() => param(page, "screen")).toBe("2d");

  // 고른 칸을 다시 눌러도 풀리지 않는다.
  await page.getByTestId("screen-2d").click();
  await expect(page.getByTestId("plot-aerial")).toBeVisible();

  await page.getByTestId("screen-3d").click();
  await expect(scene(page)).toBeVisible();
  await idle(page);
  await expect(sceneCanvas(page)).toBeVisible();
  await expect(page.getByTestId("plot-aerial")).toHaveCount(0);
  await expect(page.getByTestId("screen-3d")).toBeFocused();
  await expect.poll(() => param(page, "screen")).toBeNull();
});

test("(3) 화면을 바꿔도 값과 컷라인이 남는다", async ({ page }) => {
  await openAnalysis(page);
  await expect(page.getByTestId("stat-center")).toHaveText(/\d\.\d{4}/);
  const na = page.getByTestId("control-na-input");
  await na.fill("1.1");
  await na.press("Enter");
  const cut = page.getByTestId("cutline-position-input");
  await cut.fill("40");
  await cut.press("Enter");
  await expect(cut).toHaveValue("40");

  await page.getByTestId("screen-3d").click();
  await idle(page);
  await expect(na).toHaveValue("1.10");
  await page.getByTestId("screen-2d").click();
  await expect(na).toHaveValue("1.10");
  await expect(cut).toHaveValue("40");
});

test("(4) screen이 없는 옛 링크는 3D로 열리고 값이 복원된다", async ({
  page,
}) => {
  await page.goto("./?v=1&p=l_shape&na=1.2");
  await expect(scene(page)).toBeVisible();
  await expect(page.getByTestId("preset-radio-l_shape")).toBeChecked();
  await expect(page.getByTestId("control-na-input")).toHaveValue("1.20");
  await expect(page.getByTestId("link-notice")).toHaveCount(0);
});

test("(5) 모르는 screen과 at은 3D의 장비 전체로 열고 알린다", async ({
  page,
}) => {
  await page.goto("./?screen=xx&at=moon");
  await expect(scene(page)).toBeVisible();
  await expect(scene(page)).toHaveAttribute("data-at", "overview");
  await expect(page.getByTestId("link-notice")).toContainText(
    ko["link.ignored"],
  );
});

test("(6) 3D에서 단계를 누르면 보는 곳이 바뀌고 포커스는 띠에 남는다", async ({
  page,
}) => {
  await page.goto("./");
  await idle(page);
  const current = page.getByTestId("rail").locator("[aria-current]");
  await expect(current).toHaveCount(0);

  const mask = page.getByTestId("rail-mask");
  await mask.click();
  await expect(scene(page)).toHaveAttribute("data-at", "reticle");
  await expect(mask).toBeFocused();
  await expect(mask).toHaveAttribute("aria-current", "step");
  await expect(current).toHaveCount(1);

  const wafer = page.getByTestId("rail-wafer");
  await wafer.click();
  await expect(scene(page)).toHaveAttribute("data-at", "wafer");
  await expect(scene(page)).toHaveAttribute("data-level", "wafer");
  await expect(scene(page)).toHaveAttribute("data-show", "resist");
  await expect(wafer).toBeFocused();
  await expect(wafer).toHaveAttribute("aria-current", "step");
  await expect.poll(() => param(page, "at")).toBe("wafer");
  await expect.poll(() => param(page, "show")).toBe("resist");

  // 2D로 가면 그 단계를 가져간다.
  await page.getByTestId("screen-2d").click();
  await expect(wafer).toHaveAttribute("aria-current", "step");
});

test("(6b) 장비 전체에서 2D로 가면 지금 단계는 Aerial image다", async ({
  page,
}) => {
  await page.goto("./");
  await idle(page);
  await page.getByTestId("screen-2d").click();
  await expect(page.getByTestId("rail-aerial")).toHaveAttribute(
    "aria-current",
    "step",
  );
  // 2D에서 고른 단계로 카메라를 옮기지 않는다.
  await page.getByTestId("rail-mask").click();
  await page.getByTestId("screen-3d").click();
  await expect(scene(page)).toHaveAttribute("data-at", "overview");
});

test("(7) 3D에서는 컨트롤의 포커스가 보는 곳과 지금 단계를 바꾸지 않는다", async ({
  page,
}) => {
  await page.goto("./");
  await idle(page);
  await page.getByTestId("control-na-input").focus();
  await expect(scene(page)).toHaveAttribute("data-at", "overview");
  await expect(page.getByTestId("rail").locator("[aria-current]")).toHaveCount(
    0,
  );

  await page.getByTestId("rail-mask").click();
  await page.getByTestId("control-na-input").focus();
  await expect(scene(page)).toHaveAttribute("data-at", "reticle");
  await expect(page.getByTestId("rail-mask")).toHaveAttribute(
    "aria-current",
    "step",
  );
});

test.describe("엔진 없음", () => {
  // 막은 요청이 콘솔 오류를 낸다.
  test.afterEach(() => {
    consoleErrors = [];
  });

  test("(8) 엔진을 불러오지 못하면 3D에서도 본문이 오류 블록이다", async ({
    page,
  }) => {
    await page.route("**/*.wasm", (route) => route.abort());
    await page.goto("./");
    await expect(page.getByTestId("engine-error")).toBeVisible();
    await expect(scene(page)).toHaveCount(0);
    await expect(page.getByTestId("screen-3d")).toHaveAttribute(
      "data-state",
      "on",
    );
  });
});
