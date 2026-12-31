import { expect, type Page, test } from "@playwright/test";
import { ko } from "../src/i18n/ko";
import { pretendHardwareGpu } from "./renderer";

// 화질 단계(D-33, D-41), WebGL context 손실의 복구, GPU 자원의 누수. 헤드리스는 소프트웨어 렌더러라
// 맨 주소는 `low`로 시작하고, `high`를 보는 검사는 `pretendHardwareGpu`로 연다. 픽셀이 아니라 장면
// 상자의 `data-*`와 캔버스의 속성을 본다.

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
const notes = (page: Page) => page.getByTestId("scene-notes");
const canvas = (page: Page) =>
  scene(page).getByTestId("scene-view").locator("canvas");
const attr = async (page: Page, name: string) =>
  (await scene(page).getAttribute(name)) ?? "";

async function idle(page: Page) {
  await expect(scene(page)).toHaveAttribute("data-camera", "idle");
}

async function open(page: Page, address = "./") {
  await page.goto(address);
  await idle(page);
  await expect(scene(page)).toHaveAttribute("data-result-version", /^[1-9]/);
  await expect(scene(page)).toHaveAttribute("data-tier", /^(high|low)$/);
}

/** 그려진 캔버스의 그리기 버퍼 폭 ÷ CSS 폭과 안티에일리어싱 */
const buffer = (page: Page) =>
  canvas(page).evaluate((element: HTMLCanvasElement) => ({
    ratio: element.width / element.clientWidth,
    antialias: element.getContext("webgl2")?.getContextAttributes()?.antialias,
  }));

/**
 * 이동 하나로 `low`를 정하는 검사의 감속. 더 느리게 하면 바쁜 기계에서 800 ms의 이동에 첫 값을 버리고
 * 남는 간격이 하나뿐일 수 있고, 그러면 정하지 않고 다음 이동을 본다(D-33).
 */
const SLOW_MOVE_RATE = 2;

/** 페이지의 메인 스레드를 느리게 한다. 1이면 원래 속도다. */
async function throttle(page: Page, rate: number) {
  const session = await page.context().newCDPSession(page);
  await session.send("Emulation.setCPUThrottlingRate", { rate });
}

/**
 * 빈 바닥에서 시작해 장면을 옆으로 끌어 돌린다. `pauseMs`만큼 쉬었다가 다음 자리로 옮기면 띄엄띄엄
 * 움직이는 손이다.
 */
async function drag(page: Page, { moves = 12, pauseMs = 0 } = {}) {
  const box = await canvas(page).boundingBox();
  if (!box) throw new Error("캔버스가 없다");
  const x = box.x + 40;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let i = 1; i <= moves; i += 1) {
    if (pauseMs > 0) await page.waitForTimeout(pauseMs);
    await page.mouse.move(x + i * 12, y);
    await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => done(null))),
    );
  }
  await page.mouse.up();
}

test("(1) 맨 주소의 화질 단계와 주석이 맞는다", async ({ page }) => {
  await open(page);
  const low = (await attr(page, "data-tier")) === "low";
  await expect(notes(page).getByText(ko["scene.tier_low"])).toHaveCount(
    low ? 1 : 0,
  );
  expect(ko["scene.tier_low"]).toBe(
    "이 기기에서는 화질을 낮춰 그립니다. 계산 값은 같습니다.",
  );
});

test("(1b) 소프트웨어 렌더러는 처음부터 low다. 환경, 그림자, 안티에일리어싱이 없다", async ({
  page,
}) => {
  await open(page);
  await expect(scene(page)).toHaveAttribute("data-tier", "low");
  await expect(notes(page).getByText(ko["scene.tier_low"])).toBeVisible();
  await expect(scene(page)).toHaveAttribute("data-environment", "0");
  await expect(scene(page)).toHaveAttribute("data-contact-shadow", "0");
  await expect(scene(page)).toHaveAttribute("data-parts", "6");
  expect(await buffer(page)).toEqual({ ratio: 1, antialias: false });
});

test("(1c) 렌더러 이름이 GPU이면 high로 시작한다", async ({ page }) => {
  await pretendHardwareGpu(page);
  await open(page);
  await expect(scene(page)).toHaveAttribute("data-tier", "high");
  await expect(notes(page).getByText(ko["scene.tier_low"])).toHaveCount(0);
  await expect(scene(page)).toHaveAttribute("data-environment", "1");
  await expect(scene(page)).toHaveAttribute("data-contact-shadow", "1");
  expect((await buffer(page)).antialias).toBe(true);
});

test("(2) 첫 카메라 이동이 느리면 low로 낮추고 되올리지 않는다", async ({
  page,
}) => {
  await pretendHardwareGpu(page);
  await open(page);
  await expect(scene(page)).toHaveAttribute("data-tier", "high");

  await throttle(page, 6);
  await page.getByTestId("rail-mask").click();
  await idle(page);
  await expect(scene(page)).toHaveAttribute("data-tier", "low");
  await expect(notes(page).getByText(ko["scene.tier_low"])).toBeVisible();
  await expect(scene(page)).toHaveAttribute("data-environment", "0");
  await expect(scene(page)).toHaveAttribute("data-contact-shadow", "0");
  // 안티에일리어싱은 context를 만든 뒤에 바꿀 수 없다. 픽셀 비율은 1이다.
  expect((await buffer(page)).ratio).toBe(1);

  await throttle(page, 1);
  await page.getByTestId("rail-source").click();
  await idle(page);
  await expect(scene(page)).toHaveAttribute("data-tier", "low");

  // 2D에 다녀와 캔버스가 새로 생겨도 낮은 채다.
  await page.getByTestId("screen-2d").click();
  await page.getByTestId("screen-3d").click();
  await idle(page);
  await expect(scene(page)).toHaveAttribute("data-tier", "low");
  await expect(scene(page)).toHaveAttribute("data-environment", "0");
});

test("(2c) 이동 중에 페이지가 숨었으면 그 이동으로는 정하지 않는다", async ({
  page,
}) => {
  await pretendHardwareGpu(page);
  await open(page);
  await expect(scene(page)).toHaveAttribute("data-tier", "high");
  await throttle(page, 6);

  // 이동이 시작된 뒤에 탭이 숨었다가 돌아온 것처럼 알린다.
  await page.evaluate(async () => {
    const button = document.querySelector('[data-testid="rail-mask"]');
    (button as HTMLElement).click();
    await new Promise((done) => setTimeout(done, 0));
    for (const state of ["hidden", "visible"]) {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => state,
      });
      document.dispatchEvent(new Event("visibilitychange"));
    }
  });
  await idle(page);
  // 잰 것이 있으면 다음 프레임에 넘긴다.
  await page.waitForTimeout(1500);
  await expect(scene(page)).toHaveAttribute("data-tier", "high");

  // 그 뒤의 이동은 그대로 잰다.
  await page.getByTestId("rail-source").click();
  await idle(page);
  await expect(scene(page)).toHaveAttribute("data-tier", "low");
});

/** 결과 데이터의 해상도를 말하는 속성 */
const resultShape = async (page: Page) =>
  Object.fromEntries(
    await Promise.all(
      [
        "data-contour-lines",
        "data-resist-polygons",
        "data-resist-window",
        "data-resist-height",
        "data-resist-holes",
      ].map(async (name) => [name, await attr(page, name)] as const),
    ),
  );

test("(2b) 150 ms씩 띄엄띄엄 움직이는 끌기는 high를 낮추지 않는다", async ({
  page,
}) => {
  await pretendHardwareGpu(page);
  await open(page);
  await expect(scene(page)).toHaveAttribute("data-tier", "high");
  const azimuth = await attr(page, "data-azimuth");

  // 프레임은 손이 움직일 때만 생긴다. 그 간격(150 ms 이상)은 기기의 속도가 아니다.
  await drag(page, { moves: 8, pauseMs: 150 });
  await idle(page);
  await expect(scene(page)).not.toHaveAttribute("data-azimuth", azimuth);
  // 잰 것이 있으면 놓은 다음 프레임에 넘기고, 낮추면 그다음 프레임에 속성이 바뀐다.
  await page.waitForTimeout(500);
  await expect(scene(page)).toHaveAttribute("data-tier", "high");
  await expect(notes(page).getByText(ko["scene.tier_low"])).toHaveCount(0);

  // 끌기가 측정을 끝내 버리지 않았다: 그 뒤의 느린 카메라 이동은 낮춘다.
  await throttle(page, SLOW_MOVE_RATE);
  await page.getByTestId("rail-mask").click();
  await idle(page);
  await expect(scene(page)).toHaveAttribute("data-tier", "low");
});

test("(3) 카메라 이동으로 low가 되어도 컨투어와 레지스트는 같다", async ({
  page,
}) => {
  await pretendHardwareGpu(page);
  await open(page, "./?show=resist");
  await expect(scene(page)).toHaveAttribute("data-tier", "high");
  await expect(scene(page)).toHaveAttribute(
    "data-resist-polygons",
    /^[1-9]\d*$/,
  );
  const before = await resultShape(page);

  // 끌기는 재지 않는다. 시점을 돌려 둔 뒤 "처음 시점"의 이동(같은 축척 단계)으로 낮춘다.
  await drag(page);
  await idle(page);
  await expect(scene(page)).toHaveAttribute("data-tier", "high");
  await throttle(page, SLOW_MOVE_RATE);
  await page.getByTestId("view-reset").click();
  await idle(page);
  await expect(scene(page)).toHaveAttribute("data-tier", "low");
  await throttle(page, 1);
  expect(await resultShape(page)).toEqual(before);
});

test("(3b) 인쇄 패턴의 입체는 low와 high에서 같다", async ({
  page,
  context,
}) => {
  const address = "./?at=pattern&show=resist&p=contact_array&dose=1.5";
  await open(page, address);
  await expect(scene(page)).toHaveAttribute("data-tier", "low");
  await expect(scene(page)).toHaveAttribute("data-resist-holes", /^[1-9]\d*$/);
  const low = await resultShape(page);

  const other = await context.newPage();
  other.on("pageerror", (err) => consoleErrors.push(String(err)));
  await pretendHardwareGpu(other);
  await open(other, address);
  await expect(scene(other)).toHaveAttribute("data-tier", "high");
  expect(await resultShape(other)).toEqual(low);
});

/** 장면 캔버스의 context를 잃게 한다. `restore`면 곧바로 되살린다. */
const lose = (page: Page, restore: boolean) =>
  canvas(page).evaluate(async (element: HTMLCanvasElement, restore) => {
    const extension = element
      .getContext("webgl2")
      ?.getExtension("WEBGL_lose_context");
    if (!extension) throw new Error("WEBGL_lose_context가 없다");
    const lost = new Promise((done) =>
      element.addEventListener("webglcontextlost", done, { once: true }),
    );
    extension.loseContext();
    await lost;
    if (restore) {
      // 되살리기는 잃었다는 알림이 처리된 다음에만 받는다.
      await new Promise((done) => setTimeout(done, 50));
      extension.restoreContext();
    }
  }, restore);

for (const tier of ["low", "high"] as const) {
  test(`(4) context를 잃었다가 곧 되살리면 오류 없이 다시 그린다(${tier})`, async ({
    page,
  }) => {
    if (tier === "high") await pretendHardwareGpu(page);
    await open(page);
    await expect(scene(page)).toHaveAttribute("data-tier", tier);
    const environment = tier === "high" ? "1" : "0";
    await expect(scene(page)).toHaveAttribute("data-parts", "6");
    const frames = Number(await attr(page, "data-frames"));

    await lose(page, true);
    await expect
      .poll(async () => Number(await attr(page, "data-frames")))
      .toBeGreaterThan(frames);
    await expect(scene(page)).toHaveAttribute("data-parts", "6");
    await expect(scene(page)).toHaveAttribute("data-environment", environment);
    await expect(scene(page)).toHaveAttribute(
      "data-contact-shadow",
      environment,
    );
    await expect(scene(page)).toHaveAttribute("data-result-version", /^[1-9]/);
    // 기다리는 시간이 지나도 오류 블록은 뜨지 않는다.
    await page.waitForTimeout(3500);
    await expect(page.getByTestId("scene-error")).toHaveCount(0);
    await page.getByTestId("rail-mask").click();
    await idle(page);
  });
}

test("(5) context가 돌아오지 않으면 다시 그리기와 2D 분석을 준다", async ({
  page,
}) => {
  await open(page);
  await canvas(page).evaluate((element) => {
    Object.assign(element, { firstCanvas: true });
  });

  await lose(page, false);
  const error = page.getByTestId("scene-error");
  await expect(error).toBeVisible();
  await expect(error).toHaveAttribute("role", "alert");
  await expect(error).toContainText(ko["webgl.lost"]);
  expect(ko["webgl.lost"]).toBe(
    "3D 그리기가 멈췄습니다. 다시 그리거나 2D 분석을 보세요.",
  );
  await expect(page.getByTestId("scene-retry")).toHaveText(ko["webgl.redraw"]);
  expect(ko["webgl.redraw"]).toBe("다시 그리기");
  await expect(page.getByTestId("scene-to-analysis")).toBeVisible();
  await expect(canvas(page)).toHaveCount(0);

  // 사이드바와 계산은 그대로다.
  const na = page.getByTestId("control-na-input");
  await na.fill("1.2");
  await na.press("Enter");
  await expect(na).toHaveValue("1.20");

  await page.getByTestId("scene-retry").click();
  await expect(error).toHaveCount(0);
  await idle(page);
  await expect(scene(page)).toBeFocused();
  await expect(scene(page)).toHaveAttribute("data-result-version", /^[1-9]/);
  await expect(scene(page)).toHaveAttribute("data-parts", "6");
  expect(
    await canvas(page).evaluate((element) => "firstCanvas" in element),
  ).toBe(false);

  await lose(page, false);
  await page.getByTestId("scene-to-analysis").click();
  await expect(page.getByTestId("plot-aerial")).toBeVisible();
  await expect(page.getByTestId("screen-2d")).toBeFocused();
});

test("(5b) 폰 폭에서 context를 잃으면 장면 컨트롤이 함께 사라진다", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, "./?at=pattern&show=resist&sec=1");
  // 장면 상자 아래의 컨트롤. 명령을 들을 장면이 없으면 함께 사라져야 한다.
  const controls = [
    "view-buttons",
    "show-light",
    "section-toggle",
    "section-position-input",
  ].map((id) => page.getByTestId(id));
  for (const control of controls) await expect(control).toBeVisible();

  await lose(page, false);
  await expect(page.getByTestId("scene-error")).toBeVisible();
  for (const control of controls) await expect(control).toHaveCount(0);

  await page.getByTestId("scene-retry").click();
  await expect(page.getByTestId("scene-error")).toHaveCount(0);
  for (const control of controls) await expect(control).toBeVisible();
});

/** 값을 바꾸고 장면이 그 결과를 그릴 때까지 기다린다. */
async function redraw(page: Page, change: () => Promise<unknown>) {
  const before = Number(await attr(page, "data-result-version"));
  await change();
  await expect
    .poll(async () => Number(await attr(page, "data-result-version")))
    .toBeGreaterThan(before);
}

async function level(page: Page, name: string) {
  await page.getByTestId(`ladder-${name}`).click();
  await expect(scene(page)).toHaveAttribute("data-level", name);
  await idle(page);
}

/** 다섯 프리셋, 두 표시, 다섯 축척 단계, 단면 켜고 끄기를 한 바퀴 돌고 처음 상태로 돌아온다. */
async function tour(page: Page) {
  const presets = page.locator('[data-testid^="preset-radio-"]');
  await expect(presets).toHaveCount(5);
  for (const i of [1, 2, 3, 4, 0]) {
    await redraw(page, () => presets.nth(i).click());
  }
  for (const show of ["resist", "light"]) {
    await page.getByTestId(`show-${show}`).click();
    await expect(scene(page)).toHaveAttribute("data-show", show);
  }
  for (const name of ["mask", "wafer", "field", "pattern"]) {
    await level(page, name);
  }
  await page.getByTestId("show-resist").click();
  await expect(scene(page)).toHaveAttribute("data-resist-height", /\d/);
  await page.getByTestId("section-toggle").click();
  await expect(scene(page)).toHaveAttribute("data-section-intervals", /\d/);
  await idle(page);
  await page.getByTestId("section-toggle").click();
  await expect(scene(page)).toHaveAttribute("data-section", "0");
  await page.getByTestId("show-light").click();
  await level(page, "machine");
  await expect(scene(page)).toHaveAttribute("data-parts", "6");
}

const memory = async (page: Page) => ({
  textures: Number(await attr(page, "data-gl-textures")),
  geometries: Number(await attr(page, "data-gl-geometries")),
  programs: Number(await attr(page, "data-gl-programs")),
});

/** 화면에 적힌 수가 마지막 프레임의 것이 되게 두 번 같은 값을 읽는다. */
async function settledMemory(page: Page) {
  let last = await memory(page);
  await expect
    .poll(async () => {
      await page.waitForTimeout(300);
      const next = await memory(page);
      const same = JSON.stringify(next) === JSON.stringify(last);
      last = next;
      return same;
    })
    .toBe(true);
  return last;
}

for (const tier of ["low", "high"] as const) {
  test(`(6) 한 바퀴 돌아와도 GPU의 텍스처, 형상, 셰이더 프로그램 수가 늘지 않는다(${tier})`, async ({
    page,
  }, info) => {
    test.slow();
    // 두 번 버리기는 three나 R3F가 경고로 말한다.
    const disposal: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "warning" && /dispos/i.test(msg.text())) {
        disposal.push(msg.text());
      }
    });
    if (tier === "high") {
      await pretendHardwareGpu(page);
      // 전환이 없어야 느린 프레임의 측정이 화질을 낮추지 않는다.
      await page.emulateMedia({ reducedMotion: "reduce" });
    }
    await open(page);
    const first = await settledMemory(page);
    expect(first.textures).toBeGreaterThan(0);
    expect(first.geometries).toBeGreaterThan(0);
    expect(first.programs).toBeGreaterThan(0);
    await tour(page);
    const after = await settledMemory(page);
    await tour(page);
    const again = await settledMemory(page);
    info.annotations.push({
      type: "gl-memory",
      description: JSON.stringify({ tier, first, after, again }),
    });
    console.log(`gl-memory ${tier} ${JSON.stringify({ first, after, again })}`);
    await expect(scene(page)).toHaveAttribute("data-tier", tier);
    expect(after).toEqual(first);
    expect(again).toEqual(first);
    expect(disposal).toEqual([]);
  });
}

test("(7) 터치 화면에서 그리기 버퍼는 CSS 폭의 1.5배를 넘지 않는다", async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({
    baseURL,
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 3,
  });
  for (const tier of ["high", "low"] as const) {
    const page = await context.newPage();
    page.on("pageerror", (err) => consoleErrors.push(String(err)));
    if (tier === "high") await pretendHardwareGpu(page);
    await open(page);
    await expect(scene(page)).toHaveAttribute("data-tier", tier);
    await expect
      .poll(async () => (await buffer(page)).ratio)
      .toBeCloseTo(tier === "high" ? 1.5 : 1, 1);
    expect((await buffer(page)).ratio).toBeLessThanOrEqual(1.5 + 0.01);
    await page.close();
  }
  await context.close();
});
