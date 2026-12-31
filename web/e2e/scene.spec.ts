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
// 장면 상자에는 범례의 색 막대 canvas도 있다. 3D를 그리는 것은 `scene-view` 안의 하나다.
const sceneCanvas = (page: Page) =>
  scene(page).getByTestId("scene-view").locator("canvas");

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
  // 장면 상자의 높이는 100dvh - 176px이고, 주석이 두 줄(32px)보다 높으면 그만큼 준다(D-44). 주석의
  // 높이는 글꼴에 달려 있어 둘의 합을 본다(544 + 32).
  const frame = await scene(page).boundingBox();
  const notes = await page.getByTestId("scene-notes").boundingBox();
  if (!frame || !notes) throw new Error("장면이나 주석의 상자가 없다");
  expect(notes.height).toBeGreaterThanOrEqual(32);
  expect(frame.height + notes.height).toBe(576);
  expect(notes.y + notes.height).toBeLessThanOrEqual(720);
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

const view = (page: Page) => page.getByTestId("scene-view");

/** 그때까지 그린 프레임 수(시험용 속성) */
const frames = async (page: Page) =>
  Number(await scene(page).getAttribute("data-frames"));

const distance = async (page: Page) =>
  Number(await scene(page).getAttribute("data-distance"));

/** 누르기 전에 걸어, 장면 상자의 `data-camera`와 캔버스를 감싼 요소의 opacity를 차례로 적는다. */
async function record(page: Page) {
  await page.evaluate(() => {
    const log = { camera: [] as string[], opacity: [] as string[] };
    Object.assign(window, { sceneLog: log });
    const box = document.querySelector('[data-testid="scene"]');
    const wrapper = document.querySelector<HTMLElement>(
      '[data-testid="scene-view"]',
    );
    if (!box || !wrapper) throw new Error("장면이 없다");
    new MutationObserver(() => {
      log.camera.push(box.getAttribute("data-camera") ?? "");
    }).observe(box, { attributeFilter: ["data-camera"] });
    new MutationObserver(() => {
      log.opacity.push(wrapper.style.opacity);
    }).observe(wrapper, { attributeFilter: ["style"] });
  });
}

const recorded = (page: Page) =>
  page.evaluate(
    () =>
      (
        window as unknown as {
          sceneLog: { camera: string[]; opacity: string[] };
        }
      ).sceneLog,
  );

test("(9) 단계를 누르면 카메라가 여러 프레임에 걸쳐 그 정거장으로 간다", async ({
  page,
}) => {
  await page.goto("./");
  await idle(page);
  await expect(scene(page)).toHaveAttribute("data-azimuth", "-20.0");
  await expect(scene(page)).toHaveAttribute("data-polar", "62.0");
  const overview = await distance(page);
  expect(overview).toBeCloseTo(2.03, 3);

  await record(page);
  const before = await frames(page);
  await page.getByTestId("rail-mask").click();
  await expect(scene(page)).toHaveAttribute("data-at", "reticle");
  await idle(page);

  expect((await recorded(page)).camera).toContain("moving");
  expect(await distance(page)).toBeLessThan(overview);
  expect(await distance(page)).toBeCloseTo(1.5, 3);
  // 순간 이동이면 두세 프레임으로 끝난다.
  expect((await frames(page)) - before).toBeGreaterThan(5);
});

test("(10) 축척 단계가 바뀌면 장면을 바꾸고 새 장면의 정거장에 선다", async ({
  page,
}) => {
  await page.goto("./");
  await idle(page);
  await record(page);

  await page.getByTestId("rail-wafer").click();
  await idle(page);
  await expect(scene(page)).toHaveAttribute("data-level", "wafer");
  await expect(view(page)).toHaveCSS("opacity", "1");
  expect(await distance(page)).toBeCloseTo(58, 2);
  // 장면을 바꾸는 순간은 가린다.
  expect((await recorded(page)).opacity).toContain("0");
  expect((await readPixels(page, sceneCanvas(page))).painted).toBeGreaterThan(
    0.05,
  );

  await page.getByTestId("rail-aerial").click();
  await idle(page);
  await expect(scene(page)).toHaveAttribute("data-level", "pattern");
  await expect(view(page)).toHaveCSS("opacity", "1");
  expect(await distance(page)).toBeCloseTo(23.79, 1);
  expect((await readPixels(page, sceneCanvas(page))).painted).toBeGreaterThan(
    0.05,
  );

  await page.getByTestId("rail-source").click();
  await idle(page);
  await expect(scene(page)).toHaveAttribute("data-level", "machine");
  await expect(view(page)).toHaveCSS("opacity", "1");
  expect(await distance(page)).toBeCloseTo(1.4, 3);
});

test("(11) 이동 중에 다른 곳을 누르면 새 목표로 간다", async ({ page }) => {
  await page.goto("./");
  await idle(page);

  await page.getByTestId("rail-wafer").click();
  await page.getByTestId("rail-mask").click();
  await idle(page);
  await expect(scene(page)).toHaveAttribute("data-at", "reticle");
  await expect(scene(page)).toHaveAttribute("data-level", "machine");
  await expect(view(page)).toHaveCSS("opacity", "1");
  expect(await distance(page)).toBeCloseTo(1.5, 3);

  // 장면을 바꿀 즈음에 눌러도 같다. 어느 순간에 걸리든 끝은 새 목표다.
  await page.getByTestId("rail-wafer").click();
  await page.waitForTimeout(420);
  await page.getByTestId("rail-mask").click();
  await idle(page);
  await expect(scene(page)).toHaveAttribute("data-level", "machine");
  await expect(view(page)).toHaveCSS("opacity", "1");
  expect(await distance(page)).toBeCloseTo(1.5, 3);
});

test.describe("움직임 줄이기", () => {
  test.use({ contextOptions: { reducedMotion: "reduce" } });

  test("(12) 전환 없이 바로 옮겨 간다", async ({ page }) => {
    await page.goto("./");
    await idle(page);
    await record(page);
    const before = await frames(page);

    await page.getByTestId("rail-wafer").click();
    await expect(scene(page)).toHaveAttribute("data-camera", "idle", {
      timeout: 1000,
    });
    await expect(scene(page)).toHaveAttribute("data-level", "wafer");
    expect(await distance(page)).toBeCloseTo(58, 2);
    const log = await recorded(page);
    expect(log.opacity.filter((o) => o !== "" && o !== "1")).toEqual([]);
    expect((await frames(page)) - before).toBeLessThan(8);
  });
});

test("(13) at이 있는 링크는 장비를 거치지 않고 그 단계에 선다", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const levels: string[] = [];
    Object.assign(window, { sceneLevels: levels });
    new MutationObserver(() => {
      const level = document
        .querySelector('[data-testid="scene"]')
        ?.getAttribute("data-level");
      if (level && levels.at(-1) !== level) levels.push(level);
    }).observe(document, {
      subtree: true,
      childList: true,
      attributeFilter: ["data-level"],
    });
  });
  await page.goto("./?at=pattern");
  await idle(page);
  await expect(page.getByTestId("rail-aerial")).toContainText(/\d\.\d{4}/);
  await idle(page);
  expect(
    await page.evaluate(
      () => (window as unknown as { sceneLevels: string[] }).sceneLevels,
    ),
  ).toEqual(["pattern"]);
  expect(await distance(page)).toBeCloseTo(23.79, 1);
});

test("(14) 도착한 뒤에는 프레임을 그리지 않는다", async ({ page }) => {
  await page.goto("./");
  await idle(page);
  await expect(page.getByTestId("rail-aerial")).toContainText(/\d\.\d{4}/);
  await page.getByTestId("rail-mask").click();
  await idle(page);

  /** 화면이 `ms` 동안 새로 그려지는 것을 기다린 뒤 장면의 프레임 수를 읽는다. */
  const after = (ms: number) =>
    page.evaluate(
      (ms) =>
        new Promise<number>((done) => {
          const end = performance.now() + ms;
          const tick = () => {
            if (performance.now() < end) return requestAnimationFrame(tick);
            done(
              Number(
                document
                  .querySelector('[data-testid="scene"]')
                  ?.getAttribute("data-frames"),
              ),
            );
          };
          requestAnimationFrame(tick);
        }),
      ms,
    );
  // 도착을 알린 뒤의 마무리 프레임이 지나가게 한다.
  const settled = await after(100);
  expect(settled).toBeGreaterThan(0);
  expect(await after(500)).toBe(settled);
});

test("(15) 2D에 갔다가 돌아오면 카메라는 마지막 곳에 선다", async ({
  page,
}) => {
  await page.goto("./");
  await idle(page);
  await page.getByTestId("rail-mask").click();
  await idle(page);
  await page.getByTestId("screen-2d").click();
  await expect(scene(page)).toHaveCount(0);
  await page.getByTestId("screen-3d").click();
  await idle(page);
  await expect(scene(page)).toHaveAttribute("data-at", "reticle");
  expect(await distance(page)).toBeCloseTo(1.5, 3);
});

test("(16) 결과의 창이 커지면 인쇄 패턴 단계는 그만큼 물러선다", async ({
  page,
}) => {
  await page.goto("./?at=pattern");
  await idle(page);
  await expect(page.getByTestId("rail-aerial")).toContainText(/\d\.\d{4}/);
  expect(await distance(page)).toBeCloseTo(23.79, 1);

  // 피치 400 nm의 관심 영역 반폭은 600 nm에서 1000 nm(계산 타일의 반)가 된다. 거리는 창에 비례한다.
  const pitch = page.getByTestId("control-pitch-input");
  await pitch.fill("400");
  await pitch.press("Enter");
  await expect.poll(() => distance(page)).toBeCloseTo(39.64, 1);
  await idle(page);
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
