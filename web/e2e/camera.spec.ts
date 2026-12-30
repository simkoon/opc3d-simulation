import { expect, type Page, test } from "@playwright/test";
import { ko } from "../src/i18n/ko";
import { stationPose } from "../src/scene/controls";

// 카메라의 입력(D-28, D-40, SCN-01). 시점 버튼, 키보드, 끌기, 휠, 터치. 소프트웨어 GL에서도 돈다.
// 시간이 아니라 `data-camera`와 `data-*` 값을 기다린다.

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

async function idle(page: Page) {
  await expect(scene(page)).toHaveAttribute("data-camera", "idle");
}

/** 장면을 열고 첫 도착까지 기다린다. */
async function open(page: Page, address = "./") {
  await page.goto(address);
  await idle(page);
  await expect(scene(page)).toHaveAttribute("data-distance", /\d/);
}

const read = async (page: Page, name: string) =>
  Number(await scene(page).getAttribute(`data-${name}`));

/** 지금 자세의 시험용 값 */
async function pose(page: Page) {
  return {
    azimuth: await read(page, "azimuth"),
    polar: await read(page, "polar"),
    distance: await read(page, "distance"),
  };
}

const azimuth = (page: Page, value: string) =>
  expect(scene(page)).toHaveAttribute("data-azimuth", value);

const polar = (page: Page, value: string) =>
  expect(scene(page)).toHaveAttribute("data-polar", value);

/** 상대 오차 1% 안 */
async function distanceNear(page: Page, expected: number) {
  await expect
    .poll(async () =>
      Math.abs((await read(page, "distance")) / expected - 1).toFixed(2),
    )
    .toBe("0.00");
}

async function press(page: Page, testId: string, times = 1) {
  for (let i = 0; i < times; i++) await page.getByTestId(testId).click();
}

const BUTTONS = [
  ["rotate-left", "camera.left"],
  ["rotate-right", "camera.right"],
  ["zoom-in", "camera.zoom_in"],
  ["zoom-out", "camera.zoom_out"],
  ["view-reset", "camera.reset"],
] as const;

test("(1) 시점 버튼이 장면의 오른쪽 아래에 있고 이름이 있다", async ({
  page,
}) => {
  await open(page);
  await expect(
    page.getByRole("group", { name: ko["camera.group"], exact: true }),
  ).toBeVisible();
  for (const [testId, key] of BUTTONS) {
    await expect(page.getByTestId(testId)).toBeVisible();
    await expect(page.getByTestId(testId)).toHaveAccessibleName(ko[key]);
  }
  await expect(page.getByTestId("view-top")).toHaveCount(0);

  // 장면 상자의 안쪽 모서리에서 8px(테두리 1px)
  const box = await scene(page).boundingBox();
  const group = await page.getByTestId("view-buttons").boundingBox();
  if (!box || !group) throw new Error("상자가 없다");
  expect(box.x + box.width - (group.x + group.width)).toBeCloseTo(9, 0);
  expect(box.y + box.height - (group.y + group.height)).toBeCloseTo(9, 0);

  for (const at of ["pattern", "mask"]) {
    await open(page, `./?at=${at}`);
    await expect(page.getByTestId("view-top")).toBeVisible();
    await expect(page.getByTestId("view-top")).toHaveAccessibleName(
      ko["camera.top"],
    );
  }
});

test("(2) 돌리기 버튼은 15도씩 돌리고 75도에서 멈춘다", async ({ page }) => {
  await open(page);
  await azimuth(page, "-20.0");

  await press(page, "rotate-right");
  await azimuth(page, "-5.0");
  await idle(page);
  await press(page, "rotate-left");
  await azimuth(page, "-20.0");

  await press(page, "rotate-right", 8);
  await azimuth(page, "75.0");
  await press(page, "rotate-left", 12);
  await azimuth(page, "-75.0");
  await idle(page);
  await expect(scene(page)).toHaveAttribute("data-at", "overview");
});

test("(3) 확대와 축소 버튼은 1.25배씩이고 거리의 범위를 지킨다", async ({
  page,
}) => {
  await open(page);
  const start = await read(page, "distance");

  await press(page, "zoom-in");
  await distanceNear(page, start / 1.25);
  await press(page, "zoom-in", 6);
  await distanceNear(page, start * 0.5);
  await press(page, "zoom-out", 10);
  await distanceNear(page, start * 1.6);
  await idle(page);
  await expect(scene(page)).toHaveAttribute("data-at", "overview");
});

test("(4) 처음 시점은 정거장의 기본 자세로 돌아간다", async ({ page }) => {
  await open(page);
  const first = await pose(page);

  await press(page, "rotate-right", 2);
  await press(page, "zoom-in", 2);
  await scene(page).focus();
  await page.keyboard.press("ArrowUp");
  await azimuth(page, "10.0");
  await polar(page, "47.0");

  await press(page, "view-reset");
  await azimuth(page, first.azimuth.toFixed(1));
  await polar(page, first.polar.toFixed(1));
  await distanceNear(page, first.distance);
  await idle(page);
  expect(await pose(page)).toEqual(first);
});

test("(5) 위에서 보기는 내려다보는 각을 88도로 한다", async ({ page }) => {
  await open(page, "./?at=pattern");
  await press(page, "view-top");
  await polar(page, "2.0");
  await idle(page);
  await expect(scene(page)).toHaveAttribute("data-at", "pattern");
});

test("(6) 장면에 포커스가 있으면 키로 돌리고 확대한다", async ({ page }) => {
  await open(page);
  const first = await pose(page);
  const describedBy = await scene(page).getAttribute("aria-describedby");
  // 장면의 요약(scene-summary) 뒤에 조작 키의 안내가 온다.
  const keys = describedBy?.split(" ").at(-1);
  await expect(page.locator(`[id="${keys}"]`)).toHaveText(ko["scene.keys"]);

  await scene(page).focus();
  await expect(scene(page)).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await azimuth(page, "-5.0");
  await page.keyboard.press("ArrowLeft");
  await azimuth(page, "-20.0");
  await page.keyboard.press("ArrowUp");
  await polar(page, "47.0");
  await page.keyboard.press("ArrowDown");
  await polar(page, "62.0");
  await page.keyboard.press("+");
  await distanceNear(page, first.distance / 1.25);
  await page.keyboard.press("-");
  await distanceNear(page, first.distance);
  await page.keyboard.press("=");
  await distanceNear(page, first.distance / 1.25);

  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Home");
  await azimuth(page, "-20.0");
  await distanceNear(page, first.distance);
  await idle(page);

  await page.getByTestId("rail-mask").click();
  await expect(scene(page)).toHaveAttribute("data-at", "reticle");
  await idle(page);
  await scene(page).focus();
  await page.keyboard.press("Escape");
  await expect(scene(page)).toHaveAttribute("data-at", "overview");
  await idle(page);
});

test("(7) 장면 밖의 방향키는 카메라를 돌리지 않고 Tab은 갇히지 않는다", async ({
  page,
}) => {
  await open(page);
  await page.getByTestId("control-na-input").focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Home");
  // 장면 상자 안의 버튼에 포커스가 있어도 방향키는 카메라의 것이 아니다.
  await page.getByTestId("zoom-out").focus();
  await page.keyboard.press("ArrowRight");
  await azimuth(page, "-20.0");

  await scene(page).focus();
  await page.keyboard.press("Tab");
  await expect(scene(page)).not.toBeFocused();
  // 상자 안의 순서는 부품 라벨(빛의 순서), 표시 토글(고른 칸), 다음 버튼, 시점 버튼이다. 전체 시점에는
  // 다음 버튼이 없다.
  for (const part of [
    "laser",
    "illuminator",
    "reticle",
    "lens",
    "hood",
    "stage",
  ]) {
    await expect(page.getByTestId(`part-${part}`)).toBeFocused();
    await page.keyboard.press("Tab");
  }
  await expect(page.getByTestId("show-light")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByTestId("rotate-left")).toBeFocused();
});

// --- 끌기, 휠, 터치 (D-40) ---

const sceneCanvas = (page: Page) => scene(page).locator("canvas");

/** 화면이 두 번 그려질 때까지. 컨트롤은 끌기의 이동을 프레임마다 한 번 받는다. */
const frame = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((done) => {
        requestAnimationFrame(() => requestAnimationFrame(() => done()));
      }),
  );

async function center(page: Page) {
  const box = await sceneCanvas(page).boundingBox();
  if (!box) throw new Error("캔버스가 없다");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** 지금 마우스 자리에서 가로로 `dx`만큼 여러 번에 나눠 옮긴다. */
async function moveBy(
  page: Page,
  from: { x: number; y: number },
  dx: number,
  steps = 5,
) {
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(from.x + (dx * i) / steps, from.y);
    await frame(page);
  }
}

async function drag(page: Page, dx: number, button: "left" | "right" = "left") {
  const from = await center(page);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down({ button });
  await frame(page);
  await moveBy(page, from, dx);
  await page.mouse.up({ button });
}

const scrollY = (page: Page) => page.evaluate(() => window.scrollY);

/** 페이지에 세로 스크롤이 있는가 */
const overflow = (page: Page) =>
  page.evaluate(() => {
    const root = document.documentElement;
    return root.scrollHeight - root.clientHeight;
  });

/** 캔버스를 창의 가운데에 둔다. */
async function reveal(page: Page) {
  await sceneCanvas(page).evaluate((el) =>
    el.scrollIntoView({ block: "center" }),
  );
}

const touchAction = (page: Page) =>
  sceneCanvas(page).evaluate((el) => getComputedStyle(el).touchAction);

test("(8) 끌면 돌고, 끄는 동안 moving이며, 평행 이동은 없다", async ({
  page,
}) => {
  await open(page);
  const from = await center(page);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await frame(page);
  await moveBy(page, from, 200);
  await expect(scene(page)).toHaveAttribute("data-camera", "moving");
  // 손이 멈춰도 놓기 전에는 idle이 아니다.
  for (let i = 0; i < 5; i++) await frame(page);
  await expect(scene(page)).toHaveAttribute("data-camera", "moving");
  await page.mouse.up();
  await idle(page);
  await expect(scene(page)).not.toHaveAttribute("data-azimuth", "-20.0");

  await drag(page, 3000);
  await idle(page);
  await azimuth(page, "-75.0");
  await drag(page, -6000);
  await idle(page);
  await azimuth(page, "75.0");

  // 오른쪽 버튼은 아무것도 하지 않는다.
  await press(page, "view-reset");
  await azimuth(page, "-20.0");
  await idle(page);
  const before = await pose(page);
  const target = await scene(page).getAttribute("data-target");
  expect(target).toBeTruthy();
  await drag(page, 200, "right");
  await idle(page);
  await frame(page);
  expect(await pose(page)).toEqual(before);
  await expect(scene(page)).toHaveAttribute("data-target", String(target));
});

test("(9) 페이지 스크롤이 없으면 휠이 확대한다", async ({ page }) => {
  await open(page);
  await expect(page.getByTestId("rail-aerial")).toContainText(/\d\.\d{4}/);
  expect(await overflow(page)).toBe(0);
  const before = await read(page, "distance");
  const at = await center(page);
  await page.mouse.move(at.x, at.y);
  await page.mouse.wheel(0, -200);
  await expect.poll(() => read(page, "distance")).toBeLessThan(before);
  expect(await scrollY(page)).toBe(0);
  await expect(page.getByTestId("wheel-hint")).toHaveCount(0);
});

test.describe("페이지에 세로 스크롤이 있는 창", () => {
  test.use({ viewport: { width: 800, height: 500 } });

  test("(10) 휠은 페이지를 밀고 안내를 잠깐 보인다", async ({ page }) => {
    await open(page);
    expect(await overflow(page)).toBeGreaterThan(200);
    // 장면은 좁은 화면에서 페이지의 위쪽이다(D-33). 조금 내려 둔 뒤 위로 민다. 캔버스는 아직 보인다.
    await page.evaluate(() => window.scrollTo(0, 200));
    const scrolled = await scrollY(page);
    expect(scrolled).toBeGreaterThan(100);
    const before = await pose(page);
    const at = await center(page);
    await page.mouse.move(at.x, at.y);
    await page.mouse.wheel(0, -100);
    await expect.poll(() => scrollY(page)).toBeLessThan(scrolled);
    await expect(page.getByTestId("wheel-hint")).toHaveText(
      ko["camera.wheel_hint"],
    );
    await expect(page.getByTestId("wheel-hint")).toHaveCount(0);
    await frame(page);
    expect(await pose(page)).toEqual(before);
  });

  test("(11) Ctrl이나 ⌘와 함께 돌리면 페이지는 두고 렌즈로 확대한다", async ({
    page,
  }) => {
    await open(page);
    expect(await overflow(page)).toBeGreaterThan(200);
    await reveal(page);
    const scrolled = await scrollY(page);
    const zoom = () => read(page, "zoom");
    await expect(scene(page)).toHaveAttribute("data-zoom", "1.00");
    const at = await center(page);
    await page.mouse.move(at.x, at.y);

    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -100);
    await expect.poll(zoom).toBeGreaterThan(1);
    for (let i = 0; i < 8; i++) {
      await page.mouse.wheel(0, -400);
      await frame(page);
    }
    await expect(scene(page)).toHaveAttribute("data-zoom", "2.00");
    await page.keyboard.up("Control");
    expect(await scrollY(page)).toBe(scrolled);

    await press(page, "view-reset");
    await expect(scene(page)).toHaveAttribute("data-zoom", "1.00");
    await idle(page);

    await reveal(page);
    const again = await center(page);
    await page.mouse.move(again.x, again.y);
    await page.keyboard.down("Meta");
    await page.mouse.wheel(0, -100);
    await page.keyboard.up("Meta");
    await expect.poll(zoom).toBeGreaterThan(1);
    // 다른 정거장에는 확대가 따라가지 않는다.
    await page.getByTestId("rail-mask").click();
    await expect(scene(page)).toHaveAttribute("data-zoom", "1.00");
    await idle(page);
  });
});

type Point = { x: number; y: number };

/** 손가락들을 함께 옮긴다. 브라우저의 터치 처리(touch-action, 스크롤)를 거치도록 CDP로 보낸다. */
async function swipe(page: Page, from: Point[], to: Point[], steps = 8) {
  const cdp = await page.context().newCDPSession(page);
  const touchPoints = (part: number) =>
    from.map((p, id) => ({
      id,
      x: p.x + (to[id].x - p.x) * part,
      y: p.y + (to[id].y - p.y) * part,
    }));
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: touchPoints(0),
  });
  await frame(page);
  for (let i = 1; i <= steps; i++) {
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: touchPoints(i / steps),
    });
    await frame(page);
  }
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await cdp.detach();
}

const offset = (p: Point, dx: number, dy: number): Point => ({
  x: p.x + dx,
  y: p.y + dy,
});

test.describe("터치", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  test("(12) 한 손가락은 좌우로만 돌리고 세로로는 페이지를 민다", async ({
    page,
  }) => {
    await open(page);
    expect(await overflow(page)).toBeGreaterThan(200);
    expect(await touchAction(page)).toBe("pan-y");
    // 캔버스 블록은 위에 붙는다. 페이지를 내려도 장면이 보이는 채로 손가락을 댄다.
    await page.evaluate(() => window.scrollTo(0, 300));
    const before = await pose(page);
    const scrolled = await scrollY(page);
    expect(scrolled).toBeGreaterThan(100);

    // 손가락을 아래로 120px: 페이지가 위로 밀린다.
    const at = await center(page);
    await swipe(page, [offset(at, 0, -60)], [offset(at, 0, 60)]);
    await expect.poll(() => scrollY(page)).toBeLessThan(scrolled);
    await idle(page);
    await frame(page);
    expect(await pose(page)).toEqual(before);

    await reveal(page);
    const level = await center(page);
    await swipe(page, [offset(level, -60, 0)], [offset(level, 60, 0)]);
    await idle(page);
    await expect(scene(page)).not.toHaveAttribute(
      "data-azimuth",
      before.azimuth.toFixed(1),
    );
    await polar(page, before.polar.toFixed(1));

    // 가로가 큰 비스듬한 끌기는 장면이 받고, 그때도 내려다보는 각은 그대로다.
    const turned = await read(page, "azimuth");
    await swipe(page, [offset(level, 60, -25)], [offset(level, -60, 25)]);
    await idle(page);
    await expect(scene(page)).not.toHaveAttribute(
      "data-azimuth",
      turned.toFixed(1),
    );
    await polar(page, before.polar.toFixed(1));
  });

  test("(13) 두 손가락은 내려다보는 각을 바꾸고 벌리면 확대한다", async ({
    page,
  }) => {
    await open(page);
    await reveal(page);
    const before = await pose(page);
    const scrolled = await scrollY(page);
    const at = await center(page);
    const pair = (spread: number, dy: number) => [
      offset(at, -spread, dy),
      offset(at, spread, dy),
    ];

    await swipe(page, pair(40, -40), pair(40, 40));
    await idle(page);
    await expect(scene(page)).not.toHaveAttribute(
      "data-polar",
      before.polar.toFixed(1),
    );
    expect(await scrollY(page)).toBe(scrolled);

    const distance = await read(page, "distance");
    await swipe(page, pair(40, 0), pair(110, 0));
    await expect.poll(() => read(page, "distance")).toBeLessThan(distance);
    await idle(page);
  });
});

/** 포커스된 단계 단추를 누르고 곧바로 캔버스를 잡는다. 마우스는 이미 캔버스 위에 있다. */
async function goAndGrab(page: Page, step: string) {
  await page.getByTestId(step).focus();
  const from = await center(page);
  await page.mouse.move(from.x, from.y);
  await page.keyboard.press("Enter");
  await page.mouse.down();
  return from;
}

test("(14) 이동 중에 끌면 멈추고 손을 따른다", async ({ page }) => {
  await open(page);
  const from = await goAndGrab(page, "rail-mask");
  await frame(page);
  await moveBy(page, from, 100);
  await expect(scene(page)).toHaveAttribute("data-camera", "moving");
  await page.mouse.up();
  await idle(page);
  await expect(scene(page)).toHaveAttribute("data-at", "reticle");
  // 정거장의 거리(1.5)까지 가지 않고 멈췄다.
  const stopped = await pose(page);
  expect(stopped.distance).toBeGreaterThan(1.6);
  expect(stopped.azimuth).not.toBe(-20);
  for (let i = 0; i < 10; i++) await frame(page);
  expect(await pose(page)).toEqual(stopped);
});

/**
 * 이동이 시작된 직후에 **페이지 안에서** 휠을 한 번 보낸다. Playwright의 왕복으로 보내면 느린 기계에서는
 * 이동(800 ms)이 끝난 뒤에 도착해 검사가 기계의 속도를 잰다. 관찰자를 먼저 걸어 두고, `data-camera`가
 * `moving`이 되면 한 프레임을 기다려(장면이 새 목표로 움직이기 시작한 뒤) 캔버스에 `wheel`을 보낸다.
 */
async function wheelWhenMoving(page: Page, deltaY: number) {
  await page.evaluate((delta) => {
    const scene = document.querySelector<HTMLElement>('[data-testid="scene"]');
    const canvas = document.querySelector('[data-testid="scene-view"] canvas');
    if (!scene || !canvas) throw new Error("장면이 없다");
    const observer = new MutationObserver(() => {
      if (scene.dataset.camera !== "moving") return;
      observer.disconnect();
      requestAnimationFrame(() => {
        const box = canvas.getBoundingClientRect();
        document.body.dataset.wheelSentWhile = scene.dataset.camera;
        canvas.dispatchEvent(
          new WheelEvent("wheel", {
            deltaY: delta,
            clientX: box.x + box.width / 2,
            clientY: box.y + box.height / 2,
            bubbles: true,
            cancelable: true,
          }),
        );
      });
    });
    observer.observe(scene, { attributeFilter: ["data-camera"] });
  }, deltaY);
}

test("(14b) 이동 중에 휠을 돌리면 이동을 멈춘다", async ({ page }) => {
  await open(page);
  // 작은 한 번이다. 페이지 안에서 만든 `deltaY` -100은 macOS에서 거리를 0.6배로 줄여, 읽은 거리가
  // 멈춘 자리보다 휠의 크기를 말하게 된다.
  await wheelWhenMoving(page, -10);
  await page.getByTestId("rail-mask").click();
  // 휠이 이동 중에 갔다.
  await expect(page.locator("body")).toHaveAttribute(
    "data-wheel-sent-while",
    "moving",
  );
  await idle(page);
  await expect(scene(page)).toHaveAttribute("data-at", "reticle");
  // 멈추지 않았다면 이동이 끝나며 정거장의 거리(1.5)와 중심에 선다. 멈췄으면 (14)처럼 그 앞이다.
  await expect.poll(() => read(page, "distance")).toBeGreaterThan(1.6);
  // 보는 점이 정거장의 중심에 닿지 않았다. 중심은 정거장의 자세에서 읽는다(숫자를 적어 두면 부품을
  // 옮길 때 검사가 저절로 통과한다).
  const goal = stationPose("reticle", { halfWidthNm: 1, halfHeightNm: 1 });
  await expect(scene(page)).not.toHaveAttribute(
    "data-target",
    goal.target.map((v) => v.toFixed(2)).join(","),
  );
});

test("(14c) 장면을 바꾸는 동안에는 입력을 받지 않고 끝나면 다시 받는다", async ({
  page,
}) => {
  await open(page);
  const from = await goAndGrab(page, "rail-wafer");
  await moveBy(page, from, 100);
  await page.mouse.up();
  await idle(page);
  await expect(scene(page)).toHaveAttribute("data-at", "wafer");
  await azimuth(page, "0.0");
  expect(await touchAction(page)).toBe("pan-y");

  await drag(page, 100);
  await idle(page);
  await expect(scene(page)).not.toHaveAttribute("data-azimuth", "0.0");
});
