import { expect, type Page, test } from "@playwright/test";
import { ko } from "../src/i18n/ko";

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
  await expect(page.locator(`[id="${describedBy}"]`)).toHaveText(
    ko["scene.keys"],
  );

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
  await expect(page.getByTestId("rotate-left")).toBeFocused();
});
