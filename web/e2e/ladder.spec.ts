import { expect, type Page, test } from "@playwright/test";
import { ko } from "../src/i18n/ko";
import { installHold } from "./hold";

// 축척 사다리, 배지, 다음 축척 버튼, 치수선(D-31, SCN-05). 시간이 아니라 `data-camera`와 `data-level`을
// 기다린다.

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
const LEVELS = ["machine", "mask", "wafer", "field", "pattern"] as const;
type Level = (typeof LEVELS)[number];

/** 그 단계에 도착했다. */
async function arrived(page: Page, level: Level) {
  await expect(scene(page)).toHaveAttribute("data-level", level);
  await expect(scene(page)).toHaveAttribute("data-camera", "idle");
}

async function open(page: Page, address = "./") {
  await page.goto(address);
  await expect(scene(page)).toHaveAttribute("data-camera", "idle");
  await expect(page.getByTestId("ladder-machine")).toBeVisible();
}

const at = (page: Page, value: string) =>
  expect(scene(page)).toHaveAttribute("data-at", value);

const ladder = (page: Page, level: Level) =>
  page.getByTestId(`ladder-${level}`);

test("(1) 장면 위에 축척 사다리 다섯 칸이 빛의 순서로 있다", async ({
  page,
}) => {
  await open(page);
  const group = page.getByRole("radiogroup", {
    name: ko["ladder.group_aria"],
    exact: true,
  });
  await expect(group.locator("[data-testid^='ladder-']")).toHaveText(
    LEVELS.map((level) => ko[`ladder.${level}`]),
  );
  expect(
    await group
      .locator("[data-testid^='ladder-']")
      .evaluateAll((items) =>
        items.map((item) => item.getAttribute("data-testid")),
      ),
  ).toEqual(LEVELS.map((level) => `ladder-${level}`));
  await expect(ladder(page, "machine")).toHaveAttribute("data-state", "on");
  // 사다리는 장면 상자의 위다.
  const [top, box] = await Promise.all([
    group.boundingBox(),
    scene(page).boundingBox(),
  ]);
  if (!top || !box) throw new Error("상자가 없다");
  expect(top.y + top.height).toBeLessThanOrEqual(box.y);
});

test("(2) 단계마다 배지가 단위를 말하고 장비 밖에서는 축척이 다르다고 말한다", async ({
  page,
}) => {
  await open(page, "./?v=1&p=iso_line");
  await expect(page.getByTestId("rail-aerial")).toContainText(/\d\.\d{4}/);
  const notes: Record<Level, string> = {
    machine: ko["scale.note.machine"],
    mask: ko["scale.note.mask"]({ m: "4" }),
    wafer: ko["scale.note.wafer"],
    field: ko["scale.note.field"],
    pattern: ko["scale.note.pattern"]({ w: "1200", h: "1200" }),
  };
  for (const level of [...LEVELS, "machine"] as const) {
    await ladder(page, level).click();
    await arrived(page, level);
    await expect(ladder(page, level)).toHaveAttribute("data-state", "on");
    await expect(page.getByTestId("scale-badge")).toHaveText(
      ko[`scale.${level}`],
    );
    await expect(page.getByTestId("scale-note")).toHaveText(notes[level]);
    if (level !== "machine") {
      expect(notes[level].startsWith("앞 화면과 축척이 다릅니다.")).toBe(true);
    }
  }
});

test("(2b) 결과 전에는 숫자가 드는 둘째 줄을 비운다", async ({ page }) => {
  await installHold(page);
  await page.addInitScript(() => {
    (window as unknown as { __hold: boolean }).__hold = true;
  });
  await open(page, "./?v=1&at=pattern");
  await expect(page.getByTestId("scale-badge")).toHaveText(ko["scale.pattern"]);
  await expect(page.getByTestId("scale-note")).toHaveText("");
  await ladder(page, "mask").click();
  await arrived(page, "mask");
  await expect(page.getByTestId("scale-note")).toHaveText("");
  await ladder(page, "wafer").click();
  await arrived(page, "wafer");
  await expect(page.getByTestId("scale-note")).toHaveText(
    ko["scale.note.wafer"],
  );
});

test("(3) 다음 버튼 하나로 웨이퍼에서 인쇄 패턴까지 한 단계씩 내려간다", async ({
  page,
}) => {
  const next = page.getByTestId("next-level");
  await open(page, "./?v=1&at=stage");
  await expect(next).toHaveText(ko["next.wafer"]);
  await next.click();
  await at(page, "wafer");
  await arrived(page, "wafer");
  // 혼자 이어 달리지 않는다.
  await expect(next).toHaveText(ko["next.field"]);
  await at(page, "wafer");
  await next.click();
  await at(page, "field");
  await arrived(page, "field");
  await expect(next).toHaveText(ko["next.pattern"]);
  await next.click();
  await at(page, "pattern");
  await arrived(page, "pattern");
  await expect(next).toHaveCount(0);
  // 버튼이 사라지면 포커스는 장면 상자로 간다.
  await expect(scene(page)).toBeFocused();

  await open(page, "./?v=1&at=reticle");
  await expect(next).toHaveText(ko["next.mask"]);
  await next.click();
  await at(page, "mask");
  await arrived(page, "mask");
  await expect(next).toHaveCount(0);

  for (const address of ["./", "./?v=1&at=lens"]) {
    await open(page, address);
    await expect(next).toHaveCount(0);
  }
});

test("(4) 옮길 때마다 주소가 기록 없이 바뀌고 그 주소로 같은 곳이 열린다", async ({
  page,
}) => {
  await open(page, "./?v=1&at=stage");
  const length = await page.evaluate(() => history.length);
  const moves: [string, string, Level][] = [
    ["next-level", "wafer", "wafer"],
    ["next-level", "field", "field"],
    ["ladder-mask", "mask", "mask"],
    ["ladder-pattern", "pattern", "pattern"],
    ["ladder-machine", "overview", "machine"],
  ];
  const visited: [string, string, Level][] = [];
  for (const [testId, station, level] of moves) {
    await page.getByTestId(testId).click();
    await at(page, station);
    await arrived(page, level);
    if (station === "overview") {
      await expect
        .poll(() => new URL(page.url()).searchParams.get("at"))
        .toBe(null);
    } else {
      await expect
        .poll(() => new URL(page.url()).searchParams.get("at"))
        .toBe(station);
    }
    expect(await page.evaluate(() => history.length)).toBe(length);
    visited.push([page.url(), station, level]);
  }
  for (const [url, station, level] of visited) {
    await page.goto("about:blank");
    await page.goto(url);
    await at(page, station);
    await arrived(page, level);
  }
});

test("(5) 인쇄 패턴에서 Esc는 장비 전체로 돌아간다", async ({ page }) => {
  await open(page, "./?v=1&at=pattern");
  await scene(page).focus();
  await page.keyboard.press("Escape");
  await at(page, "overview");
  await arrived(page, "machine");
});

test("(6) 사다리를 누른 포커스는 그 칸에 남고 다시 눌러도 풀리지 않는다", async ({
  page,
}) => {
  await open(page);
  const cell = ladder(page, "wafer");
  await cell.click();
  await arrived(page, "wafer");
  await expect(cell).toBeFocused();
  await cell.click();
  await expect(cell).toHaveAttribute("data-state", "on");
  await at(page, "wafer");
});

test("(6c) 부품 정거장에서 켜져 있는 장비 칸을 누르면 장비 전체로 돌아간다", async ({
  page,
}) => {
  await open(page, "./?v=1&at=lens");
  await at(page, "lens");
  const cell = ladder(page, "machine");
  await expect(cell).toHaveAttribute("data-state", "on");
  await cell.click();
  await at(page, "overview");
  await arrived(page, "machine");
  await expect(cell).toHaveAttribute("data-state", "on");
  await expect(cell).toBeFocused();
});

for (const [width, height] of [
  [1280, 720],
  [360, 780],
]) {
  test(`(6b) ${width} x ${height}에서 배지, 다음 버튼, 시점 버튼이 겹치지 않는다`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await open(page, "./?v=1&at=field");
    const boxes = [];
    for (const locator of [
      page.getByTestId("scale-badge").locator(".."),
      page.getByTestId("next-level"),
      page.getByTestId("view-buttons"),
    ]) {
      const box = await locator.boundingBox();
      if (!box) throw new Error("상자가 없다");
      boxes.push(box);
    }
    for (const [i, a] of boxes.entries()) {
      for (const b of boxes.slice(i + 1)) {
        const apart =
          a.x + a.width <= b.x ||
          b.x + b.width <= a.x ||
          a.y + a.height <= b.y ||
          b.y + b.height <= a.y;
        expect(apart).toBe(true);
      }
    }
    // 좁아도 시점 버튼의 누르는 면은 줄지 않는다.
    const zoom = await page.getByTestId("zoom-in").boundingBox();
    expect(zoom?.width).toBe(width < 900 ? 44 : 28);
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      ),
    ).toBe(0);
  });
}

/** 라벨이 보이고 장면 상자의 테두리 안에 있다. */
async function insideScene(page: Page, testId: string) {
  const label = page.getByTestId(testId);
  await expect(label).toBeVisible();
  const [inner, outer] = await Promise.all([
    label.boundingBox(),
    scene(page).boundingBox(),
  ]);
  if (!inner || !outer) throw new Error("상자가 없다");
  expect(inner.x).toBeGreaterThanOrEqual(outer.x);
  expect(inner.y).toBeGreaterThanOrEqual(outer.y);
  expect(inner.x + inner.width).toBeLessThanOrEqual(outer.x + outer.width);
  expect(inner.y + inner.height).toBeLessThanOrEqual(outer.y + outer.height);
}

test("(7) 웨이퍼에는 노광 필드 격자와 지름 치수선이 있다", async ({ page }) => {
  await open(page);
  await expect(scene(page)).not.toHaveAttribute("data-fields");
  await ladder(page, "wafer").click();
  await arrived(page, "wafer");
  await expect(scene(page)).toHaveAttribute("data-fields", /^[1-9]\d*$/);
  await expect(page.getByTestId("dim-wafer")).toHaveText("웨이퍼 지름 300 mm");
  await insideScene(page, "dim-wafer");
  await expect(page.getByTestId("dim-field")).toHaveCount(0);
  await expect(page.getByTestId("dim-reticle")).toHaveCount(0);
});

test("(8) 노광 필드에는 필드 치수선이 있고 장비에는 웨이퍼와 레티클의 것이 있다", async ({
  page,
}) => {
  await open(page, "./?v=1&at=field");
  await expect(page.getByTestId("dim-field")).toHaveText(
    "노광 필드 26 × 33 mm",
  );
  await insideScene(page, "dim-field");
  await expect(page.getByTestId("dim-wafer")).toHaveCount(0);
  await ladder(page, "machine").click();
  await arrived(page, "machine");
  await expect(page.getByTestId("dim-field")).toHaveCount(0);
  await expect(page.getByTestId("dim-wafer")).toHaveText("웨이퍼 지름 300 mm");
  await expect(page.getByTestId("dim-reticle")).toHaveText("레티클 152 mm");
  await expect(scene(page)).not.toHaveAttribute("data-fields");
});

test("(9) 치수 라벨은 물체를 따라가고 포인터를 가로채지 않는다", async ({
  page,
}) => {
  await open(page, "./?v=1&at=wafer");
  const label = page.getByTestId("dim-wafer");
  await expect(label).toBeVisible();
  await expect(label).toHaveCSS("pointer-events", "none");
  const before = await label.boundingBox();
  await page.getByTestId("rotate-right").click();
  await expect
    .poll(async () => (await label.boundingBox())?.x)
    .not.toBe(before?.x);
});

test("(10) 강조된 필드와 무늬 자리를 누르면 내려가고, 끌면 옮기지 않는다", async ({
  page,
}) => {
  await open(page, "./?v=1&at=wafer");
  await expect(scene(page)).toHaveAttribute("data-azimuth", "0.0");
  const box = await scene(page).boundingBox();
  if (!box) throw new Error("상자가 없다");
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;

  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 20, y, { steps: 4 });
  await page.mouse.up();
  await expect(scene(page)).not.toHaveAttribute("data-azimuth", "0.0");
  await arrived(page, "wafer");
  await at(page, "wafer");

  await page.mouse.click(x, y);
  await at(page, "field");
  await arrived(page, "field");
  await page.mouse.click(x, y);
  await at(page, "pattern");
  await arrived(page, "pattern");
});

for (const [width, height] of [
  [800, 500],
  [360, 780],
]) {
  test(`(7b) ${width} x ${height}에서 지름 라벨이 축척 배지 밑에 깔리지 않는다`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await open(page, "./?v=1&at=wafer");
    await insideScene(page, "dim-wafer");
    const label = await page.getByTestId("dim-wafer").boundingBox();
    const badge = await page
      .getByTestId("scale-badge")
      .locator("..")
      .boundingBox();
    if (!label || !badge) throw new Error("상자가 없다");
    expect(label.y).toBeGreaterThanOrEqual(badge.y + badge.height);
  });
}
