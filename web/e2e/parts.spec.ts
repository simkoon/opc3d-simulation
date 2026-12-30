import { expect, type Locator, type Page, test } from "@playwright/test";
import { ko } from "../src/i18n/ko";

// 부품 선택(SCN-03, D-28, D-37). 라벨 버튼과 3D 형상이 같은 일을 한다. 형상의 자리는 장면이 라벨에 적는
// `data-anchor-x`, `data-anchor-y`에서 읽는다(화면 좌표를 적어 두지 않는다). 시간이 아니라 `data-*`를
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

const PARTS = [
  ["laser", "laser"],
  ["illuminator", "source"],
  ["reticle", "reticle"],
  ["lens", "lens"],
  ["hood", "hood"],
  ["stage", "stage"],
] as const;

const scene = (page: Page) => page.getByTestId("scene");
const label = (page: Page, id: string) => page.getByTestId(`part-${id}`);
const canvas = (page: Page) =>
  scene(page).getByTestId("scene-view").locator("canvas");

async function idle(page: Page) {
  await expect(scene(page)).toHaveAttribute("data-camera", "idle");
}

/** 장면을 열고 첫 도착, 첫 결과, 라벨의 자리잡기까지 기다린다. */
async function open(page: Page, address = "./") {
  await page.goto(address);
  await idle(page);
  await expect(scene(page)).toHaveAttribute("data-result-version", /\d/);
  await expect(label(page, "stage")).toBeVisible();
}

async function at(page: Page, station: string) {
  await expect(scene(page)).toHaveAttribute("data-at", station);
  await idle(page);
}

async function boxOf(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error("상자가 없다");
  return box;
}

/** 지시선이 닿는 점의 화면 좌표. 장면이 캔버스 기준 CSS px로 라벨에 적는다. */
async function anchorOf(page: Page, id: string) {
  const origin = await boxOf(canvas(page));
  const read = async (axis: "x" | "y") =>
    Number(await label(page, id).getAttribute(`data-anchor-${axis}`));
  await expect(label(page, id)).toHaveAttribute("data-anchor-x", /\d/);
  return { x: origin.x + (await read("x")), y: origin.y + (await read("y")) };
}

type Box = Awaited<ReturnType<typeof boxOf>>;

const overlaps = (a: Box, b: Box) =>
  a.x < b.x + b.width &&
  b.x < a.x + a.width &&
  a.y < b.y + b.height &&
  b.y < a.y + a.height;

/** 부품 라벨 여섯과 치수 라벨, 축척 배지, 아래 줄의 컨트롤이 서로 겹치지 않는다. */
async function expectNoOverlap(page: Page) {
  const named: [string, Locator][] = [
    ...PARTS.map(([id]): [string, Locator] => [id, label(page, id)]),
    ["dim-reticle", page.getByTestId("dim-reticle")],
    ["dim-wafer", page.getByTestId("dim-wafer")],
    ["scale-badge", page.getByTestId("scale-badge")],
    ["show-light", page.getByTestId("show-light")],
    ["rotate-left", page.getByTestId("rotate-left")],
  ];
  const boxes: [string, Box][] = [];
  for (const [name, locator] of named) {
    if (await locator.isVisible()) boxes.push([name, await boxOf(locator)]);
  }
  const hit: string[] = [];
  for (const [i, [a, first]] of boxes.entries()) {
    for (const [b, second] of boxes.slice(i + 1)) {
      if (overlaps(first, second)) hit.push(`${a}+${b}`);
    }
  }
  expect(hit).toEqual([]);
}

async function expectAllInside(page: Page) {
  const frame = await boxOf(scene(page));
  for (const [id] of PARTS) {
    await expect(label(page, id)).toBeVisible();
    const box = await boxOf(label(page, id));
    expect(box.x, id).toBeGreaterThanOrEqual(frame.x);
    expect(box.y, id).toBeGreaterThanOrEqual(frame.y);
    expect(box.x + box.width, id).toBeLessThanOrEqual(frame.x + frame.width);
    expect(box.y + box.height, id).toBeLessThanOrEqual(frame.y + frame.height);
  }
}

async function selected(page: Page, id: string | null) {
  if (id === null) {
    await expect(scene(page)).not.toHaveAttribute("data-selected-part");
  } else {
    await expect(scene(page)).toHaveAttribute("data-selected-part", id);
  }
  for (const [other] of PARTS) {
    if (other === id) {
      await expect(label(page, other)).toHaveAttribute("aria-current", "true");
    } else {
      await expect(label(page, other)).not.toHaveAttribute("aria-current");
    }
  }
}

test("(1) 장비 부품 목록에 여섯 라벨이 빛의 순서로 있고 장면 안에 보인다", async ({
  page,
}) => {
  await open(page);
  const list = page.getByRole("list", {
    name: ko["part.list_aria"],
    exact: true,
  });
  await expect(list.getByRole("button")).toHaveText(
    PARTS.map(([id]) => ko[`part.${id}`]),
  );
  expect(
    await list
      .getByRole("button")
      .evaluateAll((all) => all.map((b) => b.getAttribute("data-testid"))),
  ).toEqual(PARTS.map(([id]) => `part-${id}`));
  await expectAllInside(page);
  await expectNoOverlap(page);
  await selected(page, null);

  // 라벨은 장비 단계에만 있다.
  await page.getByTestId("ladder-wafer").click();
  await at(page, "wafer");
  await expect(list).toHaveCount(0);
  await page.getByTestId("ladder-machine").click();
  await at(page, "overview");
  await expectAllInside(page);
});

test("(2) 라벨을 누르면 그 부품으로 가고 Escape로 장비 전체에 오면 선택이 없다", async ({
  page,
}) => {
  await open(page);
  for (const [id, station] of PARTS) {
    await label(page, id).click();
    await at(page, station);
    await selected(page, id);
  }
  await scene(page).focus();
  await page.keyboard.press("Escape");
  await at(page, "overview");
  await selected(page, null);
});

test("(3) 라벨의 설명은 코어의 파장과 굴절률을 말한다", async ({ page }) => {
  await open(page);
  const description = {
    laser: ko["part.laser.desc"]({ lambda: "193" }),
    illuminator: ko["part.illuminator.desc"],
    reticle: ko["part.reticle.desc"],
    lens: ko["part.lens.desc"],
    hood: ko["part.hood.desc"]({ n: "1.44" }),
    stage: ko["part.stage.desc"],
  };
  for (const [id] of PARTS) {
    await expect(label(page, id)).toHaveAccessibleDescription(description[id]);
  }
});

test("(4) 돌리면 라벨이 따라 옮겨 가고 끝까지 돌려도 여섯 라벨이 보인다", async ({
  page,
}) => {
  await open(page);
  const before = await boxOf(label(page, "reticle"));
  await page.getByTestId("rotate-right").click();
  await expect
    .poll(async () => (await boxOf(label(page, "reticle"))).x)
    .not.toBe(before.x);
  for (const button of ["rotate-right", "rotate-left"]) {
    // 방위각의 제한(양쪽 60도)을 넘도록 누른다.
    for (let i = 0; i < 9; i++) await page.getByTestId(button).click();
    await idle(page);
    await expectAllInside(page);
    await expectNoOverlap(page);
  }
});

test("(5) 3D 형상을 누르면 그 부품이고, 끌면 선택이 아니다", async ({
  page,
}) => {
  await open(page);
  const lens = await anchorOf(page, "lens");
  // 6px를 넘게 끈 것은 회전이다.
  await page.mouse.move(lens.x, lens.y);
  await page.mouse.down();
  await page.mouse.move(lens.x + 20, lens.y, { steps: 4 });
  await page.mouse.up();
  await idle(page);
  await expect(scene(page)).toHaveAttribute("data-at", "overview");
  await selected(page, null);

  const turned = await anchorOf(page, "lens");
  await page.mouse.click(turned.x, turned.y);
  await at(page, "lens");
  await selected(page, "lens");
});

test("(6) 형상 위에 포인터를 올리면 라벨과 포인터 모양이 알려 준다", async ({
  page,
}) => {
  await open(page);
  const lens = await anchorOf(page, "lens");
  await expect(label(page, "lens")).not.toHaveAttribute("data-hover");
  await page.mouse.move(lens.x, lens.y, { steps: 3 });
  await expect(label(page, "lens")).toHaveAttribute("data-hover", "");
  await expect(canvas(page)).toHaveCSS("cursor", "pointer");

  // 장면의 왼쪽 아래 빈 자리
  const frame = await boxOf(scene(page));
  await page.mouse.move(frame.x + 40, frame.y + frame.height - 80, {
    steps: 3,
  });
  await expect(label(page, "lens")).not.toHaveAttribute("data-hover");
  await expect(canvas(page)).not.toHaveCSS("cursor", "pointer");
});
