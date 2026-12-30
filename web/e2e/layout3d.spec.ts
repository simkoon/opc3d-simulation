import { expect, type Locator, type Page, test } from "@playwright/test";

// 3D 화면의 폭별 배치(D-33, 02.1-UI-SPEC "다른 폭"). 1280px 미만에서는 본문이 사이드바보다 먼저이고
// 높이 600px 이상이면 캔버스 블록(사다리와 장면 상자)이 위에 붙는다. 600px 미만에서는 컨트롤이 캔버스
// 아래에 선다. 2D의 배치는 layout.spec.ts가 본다.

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
const canvas = (page: Page) =>
  scene(page).getByTestId("scene-view").locator("canvas");
const sidebar = (page: Page) => page.locator("main aside");
const PARTS = ["laser", "illuminator", "reticle", "lens", "hood", "stage"];

async function open(page: Page, address = "./") {
  await page.goto(address);
  await expect(scene(page)).toHaveAttribute("data-camera", "idle");
  await expect(scene(page)).toHaveAttribute("data-result-version", /^[1-9]/);
}

async function box(locator: Locator) {
  const found = await locator.boundingBox();
  if (!found) throw new Error("상자가 없다");
  return found;
}

/** `a`가 문서에서 `b`보다 앞인가 */
const before = async (page: Page, a: string, b: string) =>
  page.evaluate(
    ([a, b]) => {
      const first = document.querySelector(a);
      const second = document.querySelector(b);
      if (!first || !second) throw new Error(`${a} 또는 ${b}가 없다`);
      return Boolean(
        first.compareDocumentPosition(second) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      );
    },
    [a, b],
  );

const overflow = (page: Page) =>
  page.evaluate(() => {
    const root = document.documentElement;
    return {
      x: root.scrollWidth - root.clientWidth,
      y: root.scrollHeight - root.clientHeight,
    };
  });

const toBottom = (page: Page) =>
  page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));

test("(1) 1280×720의 3D 화면은 스크롤이 없고 사이드바가 장면보다 먼저다", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await open(page);
  expect((await overflow(page)).y).toBe(0);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  expect((await box(page.locator("header"))).height).toBe(40);
  expect((await box(page.getByTestId("rail"))).height).toBe(48);
  expect(await before(page, "main aside", '[data-testid="scene"]')).toBe(true);
});

test("(2) 1000×800은 사다리, 장면, 주석, 사이드바의 순서이고 캔버스 블록이 위에 붙는다", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1000, height: 800 });
  await open(page);
  const order = [
    '[data-testid="rail"]',
    '[data-testid="ladder-machine"]',
    '[data-testid="scene"]',
    '[data-testid="scene-notes"]',
    "main aside",
  ];
  for (let i = 1; i < order.length; i += 1) {
    expect(await before(page, order[i - 1], order[i]), order[i]).toBe(true);
  }
  const block = page.getByTestId("scene-block");
  expect((await box(block)).y).toBeGreaterThan(0);
  await toBottom(page);
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(200);
  expect(Math.abs((await box(block)).y)).toBeLessThanOrEqual(1);
  await expect(scene(page)).toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId("ladder-machine")).toBeInViewport();
});

/** 포커스가 사이드바 안에 있으면 그 가운데 점이 그 요소 자신에 닿는가. 밖이면 null. */
const focusShows = (page: Page) =>
  page.evaluate(() => {
    const element = document.activeElement;
    if (!element?.closest("main aside")) return null;
    const rect = element.getBoundingClientRect();
    const hit = document.elementFromPoint(
      rect.left + rect.width / 2,
      rect.top + rect.height / 2,
    );
    return {
      name:
        element.getAttribute("data-testid") ??
        element.getAttribute("aria-label") ??
        element.textContent ??
        element.tagName,
      ok: hit !== null && (element === hit || element.contains(hit)),
    };
  });

test("(3) 붙은 캔버스 블록이 사이드바의 포커스를 가리지 않는다", async ({
  page,
}) => {
  test.slow();
  await page.setViewportSize({ width: 1000, height: 800 });
  await open(page);
  // 사이드바의 첫 컨트롤에서 마지막까지, 그리고 거꾸로.
  for (const [key, start] of [
    ["Tab", "first"],
    ["Shift+Tab", "last"],
  ] as const) {
    await sidebar(page)
      .locator(
        'button:not([tabindex="-1"]), input:not([tabindex="-1"]), [role="slider"]',
      )
      [start]()
      .focus();
    const covered: string[] = [];
    let seen = 0;
    for (let i = 0; i < 60; i += 1) {
      const focus = await focusShows(page);
      if (!focus) break;
      seen += 1;
      if (!focus.ok) covered.push(focus.name);
      await page.keyboard.press(key);
    }
    expect(seen, key).toBeGreaterThan(10);
    expect(covered, key).toEqual([]);
  }
});

test("(4) 높이 600px 미만에서는 캔버스 블록이 붙지 않는다", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1000, height: 500 });
  await open(page);
  await toBottom(page);
  // 붙어 있다면 블록의 위쪽이 0이다. 두 열의 사이드바는 짧아 상자가 다 나가기 전에 페이지가 끝날 수 있다.
  expect((await box(page.getByTestId("scene-block"))).y).toBeLessThan(-200);
  expect((await box(scene(page))).y).toBeLessThan(-200);
  expect(
    await page.evaluate(
      () => getComputedStyle(document.documentElement).scrollPaddingTop,
    ),
  ).toBe("auto");
});

test("(5) 390×844 터치에서 3D가 먼저 열리고 부품 버튼이 캔버스 아래 2열이다", async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({
    baseURL,
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  const page = await context.newPage();
  page.on("pageerror", (err) => consoleErrors.push(String(err)));
  await open(page);
  const frame = await box(scene(page));
  expect((await box(sidebar(page))).y).toBeGreaterThan(frame.y + frame.height);
  expect((await overflow(page)).x).toBeLessThanOrEqual(0);

  const found = [];
  for (const id of PARTS) {
    const button = page.getByTestId(`part-${id}`);
    await expect(button).toBeVisible();
    const at = await box(button);
    expect(at.y, id).toBeGreaterThanOrEqual(frame.y + frame.height);
    expect(at.height, id).toBeGreaterThanOrEqual(44);
    found.push({ id, ...at });
  }
  expect(new Set(found.map((f) => Math.round(f.x))).size).toBe(2);
  // 빛의 순서가 DOM 순서다: 왼쪽에서 오른쪽, 위에서 아래.
  for (let i = 1; i < found.length; i += 1) {
    const [a, b] = [found[i - 1], found[i]];
    expect(b.y > a.y + 1 || b.x > a.x, b.id).toBe(true);
    expect(
      await before(
        page,
        `[data-testid="part-${a.id}"]`,
        `[data-testid="part-${b.id}"]`,
      ),
    ).toBe(true);
  }
  // 장면 위에는 지시선도 부품 버튼도 없다.
  await expect(scene(page).locator('[data-testid^="part-"]')).toHaveCount(0);

  await page.getByTestId("part-lens").tap();
  await expect(scene(page)).toHaveAttribute("data-at", "lens");
  await expect(scene(page)).toHaveAttribute("data-selected-part", "lens");
  await expect(page.getByTestId("part-lens")).toHaveAttribute(
    "aria-current",
    "true",
  );
  await expect(
    page.getByTestId("control-na-slider").getByRole("slider"),
  ).toBeFocused();
  await context.close();
});

/** 캔버스 위에 겹칠 수 있는 컨트롤과 긴 글 */
const CONTROLS = [
  "scale-note",
  "dim-thickness",
  "show-light",
  "show-resist",
  "section-toggle",
  "section-horizontal",
  "section-position-input",
  "next-level",
  "view-buttons",
  ...PARTS.map((id) => `part-${id}`),
];

test("(5b) 폰 폭에서는 컨트롤과 긴 글이 캔버스를 덮지 않는다", async ({
  page,
}) => {
  test.slow();
  for (const [width, height] of [
    [390, 844],
    [360, 780],
  ]) {
    await page.setViewportSize({ width, height });
    for (const address of [
      "./",
      "./?at=wafer",
      "./?at=pattern",
      "./?at=pattern&show=resist",
      "./?at=pattern&show=resist&sec=1",
    ]) {
      await page.goto(address);
      await expect(scene(page)).toHaveAttribute("data-camera", "idle");
      await expect(page.getByTestId("view-buttons")).toBeVisible();
      await expect(page.getByTestId("scale-note")).toBeVisible();
      // 두께의 값과 "예시 값"이라는 말은 레지스트 표시에서 늘 읽을 수 있다.
      if (address.includes("show=resist")) {
        await expect(page.getByTestId("dim-thickness")).toContainText(
          "예시 값",
        );
      }
      const frame = await box(scene(page));
      for (const id of CONTROLS) {
        const control = page.getByTestId(id);
        if ((await control.count()) === 0) continue;
        expect(
          (await box(control)).y,
          `${width} ${address} ${id}`,
        ).toBeGreaterThanOrEqual(frame.y + frame.height);
      }
      expect((await overflow(page)).x, address).toBeLessThanOrEqual(0);
    }
  }
});

test("(6) 360×640에서 캔버스는 328px이고 범례와 단면 위치가 아래에 있다", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await open(page);
  expect((await box(scene(page))).width).toBe(328);
  expect((await overflow(page)).x).toBeLessThanOrEqual(0);

  await open(page, "./?at=pattern");
  let frame = await box(scene(page));
  const legend = page.getByTestId("legend-aerial");
  await expect(legend).toHaveCount(1);
  expect((await box(legend)).y).toBeGreaterThanOrEqual(frame.y + frame.height);

  await open(page, "./?at=pattern&show=resist&sec=1");
  frame = await box(scene(page));
  const position = page.getByTestId("section-position-input");
  await expect(position).toBeVisible();
  expect((await box(position)).y).toBeGreaterThanOrEqual(
    frame.y + frame.height,
  );
  expect((await overflow(page)).x).toBeLessThanOrEqual(0);
});

test("(7) 캔버스 둘레의 배지, 칩, 토글, 버튼은 서로 겹치지 않는다", async ({
  page,
}) => {
  test.slow();
  for (const [width, height] of [
    [360, 640],
    [1280, 720],
  ]) {
    await page.setViewportSize({ width, height });
    for (const station of ["overview", "stage", "pattern"]) {
      await open(page, station === "overview" ? "./" : `./?at=${station}`);
      const items = {
        badge: page.getByTestId("scale-badge").locator(".."),
        status: scene(page).getByTestId("result-status"),
        show: page.getByTestId("show-light").locator(".."),
        next: page.getByTestId("next-level"),
        views: page.getByTestId("view-buttons"),
      };
      const found: [string, Awaited<ReturnType<typeof box>>][] = [];
      for (const [name, item] of Object.entries(items)) {
        if ((await item.count()) > 0) found.push([name, await box(item)]);
      }
      expect(found.length).toBeGreaterThanOrEqual(4);
      for (const [i, [a, p]] of found.entries()) {
        for (const [b, q] of found.slice(i + 1)) {
          const apart =
            p.x + p.width <= q.x ||
            q.x + q.width <= p.x ||
            p.y + p.height <= q.y ||
            q.y + q.height <= p.y;
          expect(apart, `${width} ${station} ${a} × ${b}`).toBe(true);
        }
      }
    }
  }
});

test("(8) 200% 확대(640×360, DPR 2)에서 가로 스크롤이 없고 붙지 않는다", async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({
    baseURL,
    viewport: { width: 640, height: 360 },
    deviceScaleFactor: 2,
  });
  const page = await context.newPage();
  page.on("pageerror", (err) => consoleErrors.push(String(err)));
  await open(page);
  expect((await overflow(page)).x).toBeLessThanOrEqual(0);
  await toBottom(page);
  const frame = await box(scene(page));
  expect(frame.y + frame.height).toBeLessThan(0);
  await context.close();
});

test("(9) 1280px 경계를 넘나들어도 캔버스는 같은 요소이고 포커스가 남는다", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1320, height: 800 });
  await open(page);
  await canvas(page).evaluate((element) => {
    Object.assign(element, { sameCanvas: true });
  });
  const version = await scene(page).getAttribute("data-result-version");
  const same = () =>
    canvas(page).evaluate((element) => "sameCanvas" in element);
  const na = page.getByTestId("control-na-input");

  for (const width of [1000, 1320]) {
    // 옮겨지는 쪽에 포커스를 둔다: 좁아지면 사이드바, 넓어지면 본문이 움직일 수 있다.
    const held = width === 1000 ? na : scene(page);
    await held.focus();
    await page.setViewportSize({ width, height: 800 });
    await expect
      .poll(() => before(page, "main aside", '[data-testid="scene"]'))
      .toBe(width >= 1280);
    await expect(held).toBeFocused();
    expect(await same()).toBe(true);
    await expect(scene(page)).toHaveAttribute(
      "data-result-version",
      version ?? "",
    );
  }
});

test("(10) 붙은 캔버스 위에서 휠을 돌리면 페이지가 밀린다", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1000, height: 800 });
  await open(page);
  const distance = await scene(page).getAttribute("data-distance");
  const frame = await box(canvas(page));
  await page.mouse.move(frame.x + 40, frame.y + frame.height / 2);
  await page.mouse.wheel(0, 400);
  await expect
    .poll(() => page.evaluate(() => window.scrollY))
    .toBeGreaterThan(100);
  await expect(page.getByTestId("wheel-hint")).toBeVisible();
  await expect(scene(page)).toHaveAttribute("data-distance", distance ?? "");
});

test("(11) 390px에서 단계 띠의 이름이 두 줄이 되어도 광축의 선 아래 칸 안에 선다", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  const cells = page.getByTestId("rail").locator("button");
  await expect(cells).toHaveCount(5);
  const rows = await cells.evaluateAll((buttons) =>
    buttons.map((button) => {
      const [axis, name] = button.querySelectorAll(":scope > span");
      const cell = button.getBoundingClientRect();
      const text = name.getBoundingClientRect();
      return {
        id: button.getAttribute("data-testid"),
        lines: Math.round(text.height / 16),
        underAxis: text.top - axis.getBoundingClientRect().bottom,
        inside: cell.bottom - text.bottom,
      };
    }),
  );
  // 폭 390px에서 "Aerial image"는 두 줄이다. 이 검사가 보는 경우가 실제로 있어야 한다.
  expect(rows.find((r) => r.id === "rail-aerial")?.lines).toBe(2);
  for (const row of rows) {
    expect(row.underAxis, `${row.id}: 광축 아래`).toBeGreaterThanOrEqual(-0.5);
    expect(row.inside, `${row.id}: 칸 안`).toBeGreaterThanOrEqual(-0.5);
  }
});

test("(12) 버튼은 빠르게 두 번 눌러도 확대되지 않고, 부품 라벨의 세로 끌기는 스크롤이다", async ({
  page,
}) => {
  await open(page);
  const touchAction = (id: string) =>
    page.getByTestId(id).evaluate((el) => getComputedStyle(el).touchAction);
  expect(await touchAction("zoom-in")).toBe("manipulation");
  expect(await touchAction("ladder-wafer")).toBe("manipulation");
  expect(await touchAction("part-lens")).toBe("pan-y");
});
