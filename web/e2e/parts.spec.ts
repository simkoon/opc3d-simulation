import { expect, type Locator, type Page, test } from "@playwright/test";
import { ko } from "../src/i18n/ko";
import { pretendHardwareGpu } from "./renderer";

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
    ...[
      "show-light",
      "show-resist",
      "rotate-left",
      "rotate-right",
      "zoom-in",
      "zoom-out",
      "view-reset",
    ].map((id): [string, Locator] => [id, page.getByTestId(id)]),
  ];
  const boxes: [string, Box][] = [];
  for (const [name, locator] of named) {
    if (await locator.isVisible()) boxes.push([name, await boxOf(locator)]);
  }
  const hit: string[] = [];
  for (const [i, [a, first]] of boxes.entries()) {
    for (const [b, second] of boxes.slice(i + 1)) {
      // 버튼끼리는 붙어 있을 수 있다. 라벨이 낀 겹침만 센다.
      const labelled = PARTS.some(([id]) => id === a || id === b);
      if (labelled && overlaps(first, second)) hit.push(`${a}+${b}`);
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

/**
 * 지금부터 `data-flash`가 켜진 요소를 모은다. 테두리는 1.2초 뒤에 꺼지므로 그때그때 읽지 않고 켜진
 * 것을 적어 둔다. 정한 것 말고 켜진 것이 없는지도 본다.
 */
async function watchFlash(page: Page) {
  await page.evaluate(() => {
    const seen: string[] = [];
    Object.assign(window, { flashed: seen });
    new MutationObserver((records) => {
      for (const { target } of records) {
        const element = target as HTMLElement;
        if (element.hasAttribute("data-flash")) {
          seen.push(element.id || (element.dataset.region ?? element.tagName));
        }
      }
    }).observe(document.body, {
      subtree: true,
      attributeFilter: ["data-flash"],
    });
  });
}

/** 앞에서 읽은 뒤에 켜진 것. 읽으면 비운다. */
const flashed = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { flashed: string[] }).flashed.splice(0).sort(),
  );

const flashOff = (page: Page) =>
  expect(page.locator("[data-flash]")).toHaveCount(0);

const slider = (page: Page, field: string) =>
  page.getByTestId(`control-${field}-slider`).getByRole("slider");

const secondNote = (page: Page) =>
  page.getByTestId("scene-notes").locator("p").nth(1);

test("(7) 조명계를 누르면 고른 조명 형태로 가고 테두리가 켜졌다 꺼진다", async ({
  page,
}) => {
  await open(page);
  await watchFlash(page);
  await label(page, "illuminator").click();
  await expect(page.getByTestId("illum-annular")).toBeFocused();
  expect(await flashed(page)).toEqual(["illumination-group"]);
  await flashOff(page);
});

test("(8) 레티클, 렌즈, 웨이퍼 스테이지는 그 컨트롤로 간다", async ({
  page,
}) => {
  await open(page);
  await watchFlash(page);
  const cases = [
    {
      id: "reticle",
      focus: page.getByTestId("preset-radio-dense_ls"),
      lit: ["dims-group", "preset-group"],
    },
    { id: "lens", focus: slider(page, "na"), lit: ["defocus", "na"] },
    { id: "stage", focus: slider(page, "defocus"), lit: ["defocus", "dose"] },
  ];
  for (const { id, focus, lit } of cases) {
    await label(page, id).click();
    await expect(focus, id).toBeFocused();
    expect(await flashed(page), id).toEqual(lit);
    await flashOff(page);
    await at(page, id);
  }
});

test("(9) 레이저와 후드는 라벨에 남고 고정된 값을 말한다", async ({ page }) => {
  const cases = [
    ["laser", ko["part.laser.desc"]({ lambda: "193" })],
    ["hood", ko["part.hood.desc"]({ n: "1.44" })],
  ];
  // 기본 조건에서는 방향 주석의 자리에 안내가 서고, 조건이 깨진 주소에서는 방향 주석이다(D-42 L11).
  for (const [address, plain] of [
    ["./", ko["note.isofocal"]],
    ["./?dose=1.05", ko["note.orientation"]],
  ] as const) {
    await open(page, address);
    await watchFlash(page);
    await expect(secondNote(page)).toHaveText(plain);
    for (const [id, text] of cases) {
      await label(page, id).click();
      await at(page, id);
      await expect(label(page, id)).toBeFocused();
      await expect(secondNote(page)).toHaveText(text);
      expect(await flashed(page)).toEqual([]);
    }
    await label(page, "stage").click();
    await at(page, "stage");
    await expect(secondNote(page)).toHaveText(plain);
  }
  // 기본 조건의 주석에는 방향 주석이 어디에도 없다.
  await open(page);
  await expect(page.getByTestId("scene-notes")).not.toContainText(
    ko["note.orientation"],
  );
});

test("(10) 렌즈의 형상을 눌러도 NA로 간다", async ({ page }) => {
  await open(page);
  await watchFlash(page);
  const lens = await anchorOf(page, "lens");
  await page.mouse.click(lens.x, lens.y);
  await expect(slider(page, "na")).toBeFocused();
  expect(await flashed(page)).toEqual(["defocus", "na"]);
  await at(page, "lens");
});

test("(11) 3D에서 단계를 누르면 포커스는 버튼에 남고 묶음의 테두리만 켜진다", async ({
  page,
}) => {
  await open(page);
  await watchFlash(page);
  const cases = [
    ["source", "source", ["illumination-group"]],
    ["mask", "reticle", ["preset-group"]],
    ["pupil", "lens", ["defocus", "na"]],
    ["aerial", "pattern", ["dose"]],
    ["wafer", "wafer", ["resist-group"]],
  ] as const;
  for (const [step, station, lit] of cases) {
    const button = page.getByTestId(`rail-${step}`);
    await button.click();
    await expect(button, step).toBeFocused();
    expect(await flashed(page), step).toEqual(lit);
    await at(page, station);
    await expect(button, step).toBeFocused();
    await flashOff(page);
  }
});

for (const [motion, behavior] of [
  ["no-preference", "smooth"],
  ["reduce", "auto"],
] as const) {
  test(`(12) 움직임 ${motion}에서 컨트롤로의 스크롤은 ${behavior}다`, async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: motion });
    await open(page);
    await watchFlash(page);
    await page.evaluate(() => {
      const seen: unknown[] = [];
      Object.assign(window, { scrolled: seen });
      const original = Element.prototype.scrollIntoView;
      Element.prototype.scrollIntoView = function (options) {
        seen.push(options);
        original.call(this, options);
      };
    });
    await label(page, "lens").click();
    await expect(slider(page, "na")).toBeFocused();
    expect(await flashed(page)).toEqual(["defocus", "na"]);
    expect(
      await page.evaluate(
        () => (window as unknown as { scrolled: unknown[] }).scrolled,
      ),
    ).toEqual([{ block: "nearest", behavior }]);
  });
}

test("(13) 컨트롤에 포커스가 가도 카메라는 그 부품에 있다", async ({
  page,
}) => {
  await open(page);
  await label(page, "illuminator").click();
  await at(page, "source");
  await expect(page.getByTestId("illum-annular")).toBeFocused();
  // 다른 컨트롤로 옮겨 가도 마찬가지다.
  await page.getByTestId("control-dose-input").focus();
  await expect(scene(page)).toHaveAttribute("data-at", "source");
  await expect(page.getByTestId("rail-source")).toHaveAttribute(
    "aria-current",
    "step",
  );
});

const PATH_SENTENCE =
  "빛은 ArF 레이저에서 조명계, 레티클, 투영 렌즈, 액침 후드를 지나 웨이퍼에 닿습니다.";

/** 앱의 알림 문단(하나뿐인 live 영역) */
const announced = (page: Page) => page.locator("p[aria-live='polite']");

test("(14) 장면 상자가 빛의 길과 지금 값을 적은 요약을 가리킨다", async ({
  page,
}) => {
  await open(page);
  const summary = page.getByTestId("scene-summary");
  const ids = (await scene(page).getAttribute("aria-describedby"))?.split(" ");
  expect(ids).toHaveLength(2);
  await expect(page.locator(`[id="${ids?.[0]}"]`)).toHaveAttribute(
    "data-testid",
    "scene-summary",
  );
  await expect(page.locator(`[id="${ids?.[1]}"]`)).toHaveText(ko["scene.keys"]);
  await expect(summary).toHaveText(
    ko["scene.summary"]({
      shape: ko["shape.annular"],
      preset: ko["preset.dense_ls.name"],
      na: "1.35",
      f: "0",
    }),
  );
  expect(await summary.textContent()).toContain(PATH_SENTENCE);
  expect((await summary.textContent())?.startsWith(PATH_SENTENCE)).toBe(true);

  const na = page.getByTestId("control-na-input");
  await na.fill("1.2");
  await na.press("Enter");
  await expect(summary).toContainText("NA 1.20");
});

test("(15) 카메라가 도착하면 보는 곳과 축척을 알린다", async ({ page }) => {
  await open(page);
  // 처음 열 때의 도착은 알리지 않는다.
  await expect(announced(page)).toHaveText(ko["status.done_sr"]);
  const moved = (name: string, scale: string) =>
    ko["scene.moved_sr"]({ name, scale });

  await label(page, "lens").click();
  await at(page, "lens");
  await expect(announced(page)).toHaveText(
    moved(ko["part.lens"], ko["scale.machine"]),
  );

  // 돌리고 확대하는 것은 알리지 않는다. 처음 시점도 같은 곳이다.
  await watchAnnounced(page);
  for (const button of ["rotate-right", "zoom-in", "view-reset"]) {
    await page.getByTestId(button).click();
    await idle(page);
  }
  await scene(page).focus();
  await page.keyboard.press("ArrowLeft");
  await idle(page);
  expect(await changes(page)).toEqual([]);

  await page.getByTestId("ladder-wafer").click();
  await at(page, "wafer");
  await expect(announced(page)).toHaveText(
    moved(ko["ladder.wafer"], ko["scale.wafer"]),
  );
  await page.getByTestId("ladder-machine").click();
  await at(page, "overview");
  await expect(announced(page)).toHaveText(
    moved(ko["scene.overview"], ko["scale.machine"]),
  );
  await page.getByTestId("rail-source").click();
  await at(page, "source");
  await expect(announced(page)).toHaveText(
    moved(ko["part.illuminator"], ko["scale.machine"]),
  );

  // 값을 바꿔 새 결과가 오면 마지막 알림 하나만 남는다.
  const na = page.getByTestId("control-na-input");
  await na.fill("1.2");
  await na.press("Enter");
  await expect(announced(page)).toHaveText(ko["status.done_sr"]);
});

test("(15b) 카메라가 도착한 뒤 2D로 바꿔도 완료를 다시 알리지 않는다", async ({
  page,
}) => {
  await open(page);
  await expect(announced(page)).toHaveText(ko["status.done_sr"]);
  await label(page, "lens").click();
  await at(page, "lens");
  await expect(announced(page)).toHaveText(
    ko["scene.moved_sr"]({
      name: ko["part.lens"],
      scale: ko["scale.machine"],
    }),
  );

  // 계산하지 않았으므로 완료의 글은 어느 조각에도 다시 들어오지 않는다. 문단의 글을 바뀔 때마다 모은다.
  await watchAnnounced(page);
  await page.getByTestId("screen-2d").click();
  await expect(page.getByTestId("plot-aerial")).toBeVisible();
  await expect(announced(page)).toHaveText("");
  await page.getByTestId("screen-3d").click();
  await idle(page);
  await page.getByTestId("screen-2d").click();
  await expect(page.getByTestId("plot-aerial")).toBeVisible();
  await page.waitForTimeout(500);
  expect((await changes(page)).filter((text) => text !== "")).toEqual([]);

  // 새 계산의 완료는 알린다.
  const na = page.getByTestId("control-na-input");
  await na.fill("1.2");
  await na.press("Enter");
  await expect(announced(page)).toHaveText(ko["status.done_sr"]);
});

test("(14b) 숫자가 아닌 입력에서 장면 요약은 NaN을 읽지 않는다", async ({
  page,
}) => {
  await open(page);
  const summary = page.getByTestId("scene-summary");
  const sentence = (na: string, f: string) =>
    ko["scene.summary"]({
      shape: ko["shape.annular"],
      preset: ko["preset.dense_ls.name"],
      na,
      f,
    });
  for (const [field, value, na, f] of [
    ["na", "", ko["compute.none"], "0"],
    ["defocus", "abc", ko["compute.none"], ko["compute.none"]],
  ]) {
    const input = page.getByTestId(`control-${field}-input`);
    await input.fill(value);
    await input.press("Enter");
    await expect(summary).toHaveText(sentence(na, f));
  }
  await expect(summary).not.toContainText("NaN");
});

/** 지금부터 알림 문단에 새로 들어온 글을 모은다. */
async function watchAnnounced(page: Page) {
  await announced(page).evaluate((element) => {
    const seen: string[] = [];
    Object.assign(window, { announcements: seen });
    new MutationObserver(() => seen.push(element.textContent ?? "")).observe(
      element,
      { subtree: true, childList: true, characterData: true },
    );
  });
}

const changes = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { announcements: string[] }).announcements,
  );

/** 겹침이 상자의 가장자리에서 떨어진 거리(8px)와 반올림 여유. 그 틈에 든 점도 가린 것이다. */
const COVER_INSET = 8.5;

/** 점을 가릴 수 있는 겹침의 상자. 상자의 가장자리에서 8px 안의 변은 가장자리까지 넓힌다. */
async function coverBoxes(page: Page): Promise<Box[]> {
  const frame = await boxOf(canvas(page));
  const found = await scene(page)
    .locator(
      "[data-avoid-labels], [data-lift-labels], [data-testid='next-level']",
    )
    .evaluateAll((all) =>
      all.map((element) => {
        const { x, y, width, height } = element.getBoundingClientRect();
        return { x, y, width, height };
      }),
    );
  return found.map((box) => widened(box, frame));
}

function widened(box: Box, frame: Box): Box {
  const reach = (edge: number, limit: number) =>
    Math.abs(edge - limit) <= COVER_INSET ? limit : edge;
  const left = reach(box.x, frame.x);
  const top = reach(box.y, frame.y);
  const right = reach(box.x + box.width, frame.x + frame.width);
  const bottom = reach(box.y + box.height, frame.y + frame.height);
  return { x: left, y: top, width: right - left, height: bottom - top };
}

const holds = (box: Box, point: { x: number; y: number }) =>
  point.x >= box.x &&
  point.x <= box.x + box.width &&
  point.y >= box.y &&
  point.y <= box.y + box.height;

/** 상자의 가운데에서 본 점의 쪽 */
function towards(point: { x: number; y: number }, frame: Box) {
  const across = (point.x - frame.x) / frame.width - 0.5;
  const along = (point.y - frame.y) / frame.height - 0.5;
  if (Math.abs(across) > Math.abs(along)) return across < 0 ? "left" : "right";
  return along < 0 ? "up" : "down";
}

/**
 * 묶여야 하는 라벨의 `data-docked` 값. 점이 장면 밖이거나 겹침 밑이면 가운데에서 본 점의 쪽이고,
 * 아니면 null이다.
 */
async function dockSide(page: Page, id: string) {
  const frame = await boxOf(canvas(page));
  const point = await anchorOf(page, id);
  const covers = await coverBoxes(page);
  const seen = holds(frame, point) && !covers.some((c) => holds(c, point));
  return seen ? null : towards(point, frame);
}

/** 묶인 라벨은 `data-docked`에 점이 있는 쪽을 적고, 점이 보이는 라벨은 그 속성이 없다. */
async function expectDocked(page: Page) {
  const docked: string[] = [];
  for (const [id] of PARTS) {
    const side = await dockSide(page, id);
    const arrow = label(page, id).locator("svg");
    if (side === null) {
      await expect(label(page, id), id).not.toHaveAttribute("data-docked");
      await expect(arrow, id).toBeHidden();
    } else {
      await expect(label(page, id), id).toHaveAttribute("data-docked", side);
      await expect(arrow, id).toBeVisible();
      docked.push(id);
    }
  }
  return docked;
}

/** 묶음은 한 열이고 위아래가 빛의 순서다. 축척 배지와 상태 칩의 상자에 닿지 않는다. */
async function expectOneColumn(page: Page, docked: readonly string[]) {
  const boxes: Box[] = [];
  for (const id of docked) boxes.push(await boxOf(label(page, id)));
  const others = [
    await boxOf(page.getByTestId("scale-badge").locator("..")),
    await boxOf(scene(page).getByTestId("result-status")),
  ];
  for (const [i, box] of boxes.entries()) {
    for (const other of others) {
      expect(overlaps(box, other), docked[i]).toBe(false);
    }
    if (i === 0) continue;
    const above = boxes[i - 1];
    expect(Math.abs(box.x - boxes[0].x), docked[i]).toBeLessThanOrEqual(1);
    const gap = box.y - (above.y + above.height);
    expect(gap, docked[i]).toBeGreaterThanOrEqual(0);
    expect(gap, docked[i]).toBeLessThanOrEqual(8);
  }
}

for (const tier of ["low", "high"] as const) {
  test(`(16) 점이 장면 밖인 라벨은 왼쪽 가장자리의 한 묶음으로 빛의 순서로 서고 방향을 가리킨다 (${tier})`, async ({
    page,
  }) => {
    test.slow();
    if (tier === "high") {
      await pretendHardwareGpu(page);
      await page.emulateMedia({ reducedMotion: "reduce" });
    }
    await open(page);
    await expect(scene(page)).toHaveAttribute("data-tier", tier);
    let most = 0;
    for (const station of ["laser", "hood", "stage"]) {
      await label(page, station).click();
      await at(page, station);
      await expectAllInside(page);
      await expectNoOverlap(page);
      const docked = await expectDocked(page);
      await expectOneColumn(page, docked);
      most = Math.max(most, docked.length);
      // 레이저를 보면 렌즈, 후드, 웨이퍼 스테이지의 점은 아래로 벗어난다. 라벨의 위아래는 빛의 순서다.
      if (station === "laser") {
        const tops = [];
        for (const id of ["lens", "hood", "stage"]) {
          tops.push((await boxOf(label(page, id))).y);
        }
        expect(tops).toEqual([...tops].sort((a, b) => a - b));
      }
    }
    // 묶음을 보는 검사가 비지 않는다.
    expect(most).toBeGreaterThanOrEqual(2);
    await expect(scene(page)).toHaveAttribute("data-tier", tier);

    // 묶인 라벨을 누르면 그 부품으로 가고, 도착하면 점의 옆에 선다.
    await expect(label(page, "laser")).toHaveAttribute("data-docked", "left");
    await label(page, "laser").click();
    await at(page, "laser");
    await selected(page, "laser");
    await expect(label(page, "laser")).not.toHaveAttribute("data-docked");
  });
}

const partOrder = (page: Page) =>
  page
    .locator('[data-testid^="part-"]')
    .evaluateAll((all) => all.map((e) => e.getAttribute("data-testid")));

/** 프레임이 멎을 때까지 기다린 뒤 1.5초 동안 늘지 않는다. */
async function expectRest(page: Page) {
  const frames = () => scene(page).getAttribute("data-frames");
  await expect
    .poll(async () => {
      const before = await frames();
      await page.waitForTimeout(500);
      return (await frames()) === before;
    })
    .toBe(true);
  const settled = await frames();
  await page.waitForTimeout(1500);
  expect(await frames()).toBe(settled);
}

for (const tier of ["low", "high"] as const) {
  test(`(20) 점이 겹침 밑에 깔린 라벨도 묶음에 서고 부품 쪽을 가리킨다 (${tier})`, async ({
    page,
  }) => {
    test.slow();
    if (tier === "high") {
      await pretendHardwareGpu(page);
      await page.emulateMedia({ reducedMotion: "reduce" });
    }
    await open(page);
    await expect(scene(page)).toHaveAttribute("data-tier", tier);
    const order = await partOrder(page);
    await expect(label(page, "laser")).toHaveAccessibleName(ko["part.laser"]);

    await page.getByTestId("rail-mask").click();
    await at(page, "reticle");

    // 전제: 레이저의 점은 장면 안이지만 표시 토글 밑(가장자리 틈 포함)이다.
    const frame = await boxOf(canvas(page));
    const point = await anchorOf(page, "laser");
    expect(holds(frame, point)).toBe(true);
    const toggle = page.getByTestId("show-light").locator("..");
    await expect(toggle).toHaveAttribute("data-lift-labels");
    const toggleBox = await boxOf(toggle);
    expect(
      holds(widened(toggleBox, frame), point),
      JSON.stringify({ point, toggleBox, frame }),
    ).toBe(true);

    const laser = label(page, "laser");
    await expect(laser).toHaveAttribute("data-docked", towards(point, frame));
    await expect(laser.locator("svg")).toBeVisible();
    expect(overlaps(await boxOf(laser), toggleBox)).toBe(false);
    await expectAllInside(page);
    await expectNoOverlap(page);
    const docked = await expectDocked(page);
    await expectOneColumn(page, docked);
    // 레이저는 겹침 밑, 웨이퍼 스테이지는 장면 밖이다.
    expect(docked).toEqual(expect.arrayContaining(["laser", "stage"]));

    expect(await partOrder(page)).toEqual(order);
    await expect(laser).toHaveAccessibleName(ko["part.laser"]);
    await expectRest(page);

    await laser.click();
    await at(page, "laser");
    await selected(page, "laser");
    await expect(laser).not.toHaveAttribute("data-docked");

    await label(page, "lens").click();
    await at(page, "lens");
    await expectAllInside(page);
    await expectNoOverlap(page);
    await expectOneColumn(page, await expectDocked(page));
  });
}

test("(19) 낮고 좁은 장면에서도 묶음이 상자 안에 있고 겹치지 않는다", async ({
  page,
}) => {
  test.slow();
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const [width, height] of [
    [800, 500],
    [600, 844],
  ]) {
    await page.setViewportSize({ width, height });
    await open(page);
    for (const station of ["laser", "stage"]) {
      await label(page, station).click();
      await at(page, station);
      await expectAllInside(page);
      await expectNoOverlap(page);
    }
  }
});

test("(17) 600px과 390px에서도 라벨이 컨트롤에 깔리거나 서로 겹치지 않는다", async ({
  page,
}) => {
  // 600px부터는 라벨이 장면 위에 선다.
  await page.setViewportSize({ width: 600, height: 844 });
  await open(page);
  await expectAllInside(page);
  await expectNoOverlap(page);

  // 그보다 좁으면 캔버스 아래의 목록이다(02.1-UI-SPEC "다른 폭").
  await page.setViewportSize({ width: 390, height: 844 });
  const frame = await boxOf(scene(page));
  // 폭이 바뀌면 목록이 장면 밖에 새로 놓인다. 그 사이에는 상자가 없으므로 던지지 않고 다시 잰다.
  await expect
    .poll(async () => (await label(page, "laser").boundingBox())?.y ?? -1)
    .toBeGreaterThanOrEqual(frame.y + frame.height);
  for (const [id] of PARTS) {
    await expect(label(page, id)).toBeVisible();
    const box = await boxOf(label(page, id));
    expect(box.y, id).toBeGreaterThanOrEqual(frame.y + frame.height);
    expect(box.x + box.width, id).toBeLessThanOrEqual(390);
  }
  await expectNoOverlap(page);
});

const distance = async (page: Page) =>
  Number(await scene(page).getAttribute("data-distance"));

test("(18) 라벨 위의 휠과 끌기는 장면의 것이고, 끈 것은 선택이 아니다", async ({
  page,
}) => {
  await open(page);
  const azimuth = await scene(page).getAttribute("data-azimuth");
  const box = await boxOf(label(page, "lens"));
  const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };

  const before = await distance(page);
  await page.mouse.move(from.x, from.y);
  await page.mouse.wheel(0, -100);
  await expect.poll(() => distance(page)).toBeLessThan(before);
  await idle(page);

  // 라벨에서 시작해 30px를 끌고 라벨 위에서 놓아도 회전이다.
  const turned = await boxOf(label(page, "lens"));
  const start = { x: turned.x + 4, y: turned.y + turned.height / 2 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 30, start.y, { steps: 5 });
  await page.mouse.up();
  await idle(page);
  await expect(scene(page)).not.toHaveAttribute("data-azimuth", `${azimuth}`);
  await expect(scene(page)).toHaveAttribute("data-at", "overview");
  await selected(page, null);
});
