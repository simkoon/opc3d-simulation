import { expect, type Locator, type Page, test } from "@playwright/test";

// 글꼴이 넓은 환경(D-44). 캔버스 아래의 주석이 두 줄보다 길어지면 1280px 이상의 3D 화면에서는 장면
// 상자가 그만큼 줄어 페이지에 세로 스크롤이 생기지 않는다. 기준 글꼴의 폭에 기대지 않도록 자간을
// 넓혀 그 환경을 만든다. 리눅스 runner의 글꼴에서 주석이 세 줄이나 네 줄이 되던 것과 같다.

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

const WIDE = "*{letter-spacing:0.1em !important}";
const PARTS = ["laser", "illuminator", "reticle", "lens", "hood", "stage"];

const scene = (page: Page) => page.getByTestId("scene");
const canvas = (page: Page) =>
  scene(page).getByTestId("scene-view").locator("canvas");
const notes = (page: Page) => page.getByTestId("scene-notes");

async function box(locator: Locator) {
  const found = await locator.boundingBox();
  if (!found) throw new Error("상자가 없다");
  return found;
}

const overflow = (page: Page) =>
  page.evaluate(
    () =>
      document.documentElement.scrollHeight -
      document.documentElement.clientHeight,
  );

async function idle(page: Page) {
  await expect(scene(page)).toHaveAttribute("data-camera", "idle");
}

/** 캔버스가 장면 상자(테두리 1px 안)를 채울 때까지 기다린다. 상자가 줄면 캔버스가 따라온다. */
async function expectCanvasFills(page: Page) {
  await expect
    .poll(
      async () =>
        (await box(scene(page))).height - (await box(canvas(page))).height,
    )
    .toBe(2);
}

/** 장면을 열고 첫 도착과 첫 결과를 기다린 뒤 자간을 넓힌다. */
async function openWide(page: Page, address: string) {
  await page.goto(address);
  await idle(page);
  await expect(scene(page)).toHaveAttribute("data-result-version", /^[1-9]/);
  await page.addStyleTag({ content: WIDE });
  await expectCanvasFills(page);
}

/** 문단은 둘 이하이고 잘리지 않으며, 주석은 장면 상자 바로 아래(간격 8px)에 있다. */
async function expectWholeNotes(page: Page, state: string) {
  const lines = notes(page).locator("p");
  expect(await lines.count(), state).toBeLessThanOrEqual(2);
  expect(
    await lines.evaluateAll((all) =>
      all
        .filter((p) => p.scrollHeight > p.clientHeight)
        .map((p) => p.textContent),
    ),
    state,
  ).toEqual([]);
  const frame = await box(scene(page));
  expect((await box(notes(page))).y, state).toBe(frame.y + frame.height + 8);
}

/** 1280×720: 스크롤이 없고 장면 상자가 주석이 늘어난 만큼 줄어 있다. */
async function expectAbsorbed(page: Page, state: string) {
  const below = await box(notes(page));
  // 시험이 실제로 넓혔다. 두 줄(32px)보다 높다.
  expect(below.height, state).toBeGreaterThan(32);
  expect(await overflow(page), state).toBe(0);
  expect(below.y + below.height, state).toBeLessThanOrEqual(720);
  expect((await box(scene(page))).height + below.height, state).toBe(576);
  await expectWholeNotes(page, state);
}

/** 페이지에 스크롤이 없으므로 장면 위의 휠은 확대다(camera.spec (9)). */
async function expectWheelZooms(page: Page, state: string) {
  const distance = async () =>
    Number(await scene(page).getAttribute("data-distance"));
  const before = await distance();
  const view = await box(canvas(page));
  await page.mouse.move(view.x + view.width / 2, view.y + view.height / 2);
  await page.mouse.wheel(0, -200);
  await expect.poll(distance, state).toBeLessThan(before);
  await idle(page);
  expect(await page.evaluate(() => window.scrollY), state).toBe(0);
  await expect(page.getByTestId("wheel-hint"), state).toHaveCount(0);
}

async function expectInsideScene(page: Page, ids: string[], state: string) {
  const frame = await box(scene(page));
  for (const id of ids) {
    const part = page.getByTestId(id);
    await expect(part, id).toBeVisible();
    const found = await box(part);
    const where = `${state} ${id}`;
    expect(found.x, where).toBeGreaterThanOrEqual(frame.x);
    expect(found.y, where).toBeGreaterThanOrEqual(frame.y);
    expect(found.x + found.width, where).toBeLessThanOrEqual(
      frame.x + frame.width,
    );
    expect(found.y + found.height, where).toBeLessThanOrEqual(
      frame.y + frame.height,
    );
  }
}

const LABELS = PARTS.map((id) => `part-${id}`);

for (const [name, address, inside] of [
  ["장비의 빛의 세기", "./", LABELS],
  ["렌즈 + 레지스트", "./?v=1&at=lens&show=resist", LABELS],
  // 인쇄 패턴에는 부품 라벨이 없다. 상자 아래쪽의 조작을 본다.
  [
    "인쇄 패턴 + 레지스트 + 단면",
    "./?at=pattern&show=resist&sec=1",
    ["section-toggle", "section-position-input", "view-buttons"],
  ],
] as const) {
  test(`(1) 1280×720, 넓은 글꼴의 ${name}: 장면 상자가 주석을 흡수한다`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await openWide(page, address);
    await expectAbsorbed(page, name);
    await expectInsideScene(page, [...inside], name);
    await expectWheelZooms(page, name);
  });
}

test("(2) 주석의 줄 수가 바뀌면 장면 상자와 캔버스와 라벨이 따라온다", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await openWide(page, "./");
  const heights: number[] = [];
  for (const show of ["show-light", "show-resist", "show-light"]) {
    await scene(page).getByTestId(show).click();
    await expect(scene(page)).toHaveAttribute(
      "data-show",
      show === "show-resist" ? "resist" : "light",
    );
    await expectCanvasFills(page);
    await expectAbsorbed(page, show);
    await expectInsideScene(page, LABELS, show);
    heights.push((await box(scene(page))).height);
  }
  // 두 표시의 주석은 줄 수가 다르다. 같으면 이 시험은 아무것도 바꾸지 않은 것이다.
  expect(heights[1]).not.toBe(heights[0]);
  expect(heights[2]).toBe(heights[0]);
});

test("(3) 화면이 높아 장면 상자가 820px 상한이면 주석 앞에 빈 틈이 없다", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 1100 });
  await openWide(page, "./");
  expect((await box(scene(page))).height).toBe(820);
  expect(await overflow(page)).toBe(0);
  await expectWholeNotes(page, "높은 화면");
});

test("(4) 화면이 아주 낮으면 장면 상자는 360px이고 페이지를 밀어 주석을 끝까지 본다", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 500 });
  for (const address of ["./", "./?at=pattern&show=resist&sec=1"]) {
    await openWide(page, address);
    expect((await box(scene(page))).height, address).toBe(360);
    expect(await overflow(page), address).toBeGreaterThan(0);
    await expectWholeNotes(page, address);
    // `main`이 넘친 부분을 자르면 주석의 아래쪽은 스크롤해도 보이지 않는다.
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    const hidden = await notes(page)
      .locator("p")
      .evaluateAll((all) =>
        all
          .filter((p) => {
            const rect = p.getBoundingClientRect();
            const hit = document.elementFromPoint(
              rect.left + 2,
              rect.bottom - 2,
            );
            return !(hit && (p === hit || p.contains(hit)));
          })
          .map((p) => p.textContent),
      );
    expect(hidden, address).toEqual([]);
  }
});

test("(5) 1280px 이상에서 좁은 화면으로 바꾸면 붙는 블록의 높이를 다시 잰다", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await openWide(page, "./");
  await page.setViewportSize({ width: 1000, height: 800 });
  await expect
    .poll(async () => {
      const block = await box(page.getByTestId("scene-block"));
      const padding = await page.evaluate(() =>
        Number.parseFloat(
          getComputedStyle(document.documentElement).scrollPaddingTop,
        ),
      );
      return padding - block.height;
    })
    .toBe(4);
});
