import { expect, type Page, test } from "@playwright/test";
import { ko } from "../src/i18n/ko";
import { ORIGIN, PX_PER_UNIT } from "../src/render/pupil";
import { MAX_ORDERS, ORDER_LIMIT } from "../src/scene/orders";
import { openAnalysis } from "./open";
import { pretendHardwareGpu } from "./renderer";

// 모양 손질(D-42)을 DOM 속성으로 본다. WebGL의 픽셀은 읽지 않는다. 장면 상자(`data-testid="scene"`)의
// `data-*`와 라벨의 자리만 본다. 헤드리스는 낮은 화질로 시작한다(D-41).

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

/** 장비의 부품 여섯, 빛의 순서 */
const PARTS = [
  "laser",
  "illuminator",
  "reticle",
  "lens",
  "hood",
  "stage",
] as const;

const scene = (page: Page) => page.getByTestId("scene");
const label = (page: Page, id: string) => page.getByTestId(`part-${id}`);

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

async function boxOf(page: Page, id: string) {
  const box = await label(page, id).boundingBox();
  if (!box) throw new Error(`라벨 ${id}의 상자가 없다`);
  return box;
}

/** 여섯 라벨이 보이고 장면 상자 안에 있다. */
async function expectLabelsInside(page: Page) {
  const frame = await scene(page).boundingBox();
  if (!frame) throw new Error("장면 상자가 없다");
  for (const id of PARTS) {
    await expect(label(page, id)).toBeVisible();
    const box = await boxOf(page, id);
    expect(box.x, id).toBeGreaterThanOrEqual(frame.x);
    expect(box.y, id).toBeGreaterThanOrEqual(frame.y);
    expect(box.x + box.width, id).toBeLessThanOrEqual(frame.x + frame.width);
    expect(box.y + box.height, id).toBeLessThanOrEqual(frame.y + frame.height);
  }
}

test("(1) 빛의 길은 점 일곱이고 레이저 정거장에서도 여섯 라벨이 장면 안에 있다", async ({
  page,
}) => {
  await open(page);
  await expect(scene(page)).toHaveAttribute("data-beam-points", "7");
  await expect(scene(page)).toHaveAttribute("data-parts", "6");
  await label(page, "laser").click();
  await at(page, "laser");
  await expectLabelsInside(page);
});

test("(2) 1280 × 720의 기본 시점에서 여섯 라벨이 겹치지 않고 장면 안에 있으며 세로 스크롤이 없다", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await open(page);
  await expectLabelsInside(page);
  const boxes = [];
  for (const id of PARTS) boxes.push({ id, ...(await boxOf(page, id)) });
  const hit: string[] = [];
  for (const [i, a] of boxes.entries()) {
    for (const b of boxes.slice(i + 1)) {
      if (
        a.x < b.x + b.width &&
        b.x < a.x + a.width &&
        a.y < b.y + b.height &&
        b.y < a.y + a.height
      ) {
        hit.push(`${a.id}+${b.id}`);
      }
    }
  }
  expect(hit).toEqual([]);
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollHeight -
        document.documentElement.clientHeight,
    ),
  ).toBe(0);
});

test("(3) 장비 단계에만 1 m 격자의 바닥이 있다", async ({ page }) => {
  await open(page);
  await expect(scene(page)).toHaveAttribute("data-floor-grid", "1");
  await page.getByTestId("ladder-mask").click();
  await expect(scene(page)).toHaveAttribute("data-level", "mask");
  await idle(page);
  await expect(scene(page)).not.toHaveAttribute("data-floor-grid");
  await page.getByTestId("ladder-machine").click();
  await expect(scene(page)).toHaveAttribute("data-level", "machine");
  await idle(page);
  await expect(scene(page)).toHaveAttribute("data-floor-grid", "1");
});

test("(4) 심선은 두 구간이고 L 형상에서도 여섯 부품을 그린다", async ({
  page,
}) => {
  await open(page);
  await expect(scene(page)).toHaveAttribute("data-core-runs", "2");
  await open(page, "./?p=l_shape");
  await expect(scene(page)).toHaveAttribute("data-parts", "6");
});

/** 웨이퍼를 그리는 세 단계를 차례로 열어 모습, 환경, 둘레의 선을 본다. */
async function expectWafer(page: Page, look: "mirror" | "flat", env: string) {
  for (const station of ["machine", "wafer", "field"]) {
    if (station !== "machine") {
      await page.getByTestId(`ladder-${station}`).click();
      await at(page, station);
    }
    await expect(scene(page), station).toHaveAttribute("data-wafer-look", look);
    await expect(scene(page), station).toHaveAttribute("data-environment", env);
    await expect(scene(page), station).toHaveAttribute("data-wafer-rim", "1");
  }
}

test("(5) high에서 세 단계의 웨이퍼는 환경을 비추고 둘레의 선이 있다", async ({
  page,
}) => {
  await pretendHardwareGpu(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page);
  await expect(scene(page)).toHaveAttribute("data-tier", "high");
  await expectWafer(page, "mirror", "1");
});

test("(6) low에서 세 단계의 웨이퍼는 평면 색이고 둘레의 선이 있다. 다른 단계에는 없다", async ({
  page,
}) => {
  await open(page);
  await expect(scene(page)).toHaveAttribute("data-tier", "low");
  await expectWafer(page, "flat", "0");
  for (const level of ["mask", "pattern"]) {
    await page.getByTestId(`ladder-${level}`).click();
    await at(page, level);
    await expect(scene(page), level).not.toHaveAttribute("data-wafer-rim");
    await expect(scene(page), level).not.toHaveAttribute("data-wafer-look");
  }
});

test("(7) 웨이퍼 단계의 노광 필드 수는 그대로다", async ({ page }) => {
  // 웨이퍼 단계는 결과를 그리지 않아 `open`의 기다림(결과와 부품 라벨)을 쓰지 않는다.
  await page.goto("./?at=wafer");
  await at(page, "wafer");
  await expect(scene(page)).toHaveAttribute("data-fields", "63");
});

const chip = (page: Page) => scene(page).getByTestId("result-status");

/** 칩 글자의 폭과, 칩을 감싼 어두운 바탕의 폭(CSS px) */
const chipWidths = (page: Page) =>
  chip(page).evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    return {
      text: range.getBoundingClientRect().width,
      panel: element.parentElement?.getBoundingClientRect().width ?? 0,
    };
  });

test("(8) 결과를 그리는 단계에만 상태 칩이 있다", async ({ page }) => {
  await open(page);
  for (const [level, count] of [
    ["machine", 1],
    ["wafer", 0],
    ["field", 0],
    ["mask", 1],
    ["pattern", 1],
  ] as const) {
    if (level !== "machine") {
      await page.getByTestId(`ladder-${level}`).click();
      await at(page, level);
    }
    await expect(chip(page), level).toHaveCount(count);
    if (count) await expect(chip(page), level).toHaveText("최종 결과");
  }
});

test("(9) 칩의 바탕은 글자만큼만 넓다", async ({ page }) => {
  await open(page);
  await expect(chip(page)).toHaveText("최종 결과");
  const { text, panel } = await chipWidths(page);
  expect(text).toBeGreaterThan(0);
  expect(panel).toBeLessThanOrEqual(text + 20);
});

test("(10) 미리보기의 칩도 글자 폭이고 점선 테두리가 있다", async ({
  page,
}) => {
  // 광원점을 줄일 수 있는 패턴이라야 미리보기가 있다.
  await open(page, "./?p=l_shape");
  const slider = page.getByTestId("control-na-slider");
  const thumb = slider.getByRole("slider");
  await thumb.scrollIntoViewIfNeeded();
  const track = await slider.boundingBox();
  const knob = await thumb.boundingBox();
  if (!track || !knob) throw new Error("NA 슬라이더의 위치를 읽지 못했다");
  const x = knob.x + knob.width / 2;
  const y = knob.y + knob.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - track.width * 0.2, y, { steps: 10 });
  await expect(chip(page)).toHaveText("미리보기");
  await expect(chip(page)).toHaveCSS("border-top-style", "dashed");
  const { text, panel } = await chipWidths(page);
  expect(panel).toBeLessThanOrEqual(text + 28);
  await page.mouse.up();
});

test("(11) 타깃과 컨투어의 선의 수는 그대로이고 컨투어는 2D와 같다", async ({
  page,
}) => {
  await open3dPattern(page);
  const count = async (name: string) =>
    Number(await scene(page).getAttribute(name));
  await expect(scene(page)).toHaveAttribute("data-contour-lines", /^[1-9]/);
  await expect(scene(page)).toHaveAttribute("data-target-lines", /^[1-9]/);
  const contour = await count("data-contour-lines");
  const target = await count("data-target-lines");
  await page.getByTestId("screen-2d").click();
  // path 하나에 선이 모두 들어 있고 선마다 `M` 하나로 시작한다.
  const lines = async (testid: string) =>
    ((await page.getByTestId(testid).getAttribute("d")) ?? "").split("M")
      .length - 1;
  await expect.poll(() => lines("contour-aerial")).toBe(contour);
  expect(await lines("target-aerial")).toBe(target);
});

/** 인쇄 패턴 단계의 빛의 세기 표시. 부품 라벨이 없어 `open`을 쓰지 않는다. */
async function open3dPattern(page: Page) {
  await page.goto("./?at=pattern&show=light");
  await at(page, "pattern");
  await expect(scene(page)).toHaveAttribute("data-result-version", /^[1-9]/);
}

/** 마스크를 그리는 두 단계(장비, 마스크 무늬)에만 가르는 값이 적힌다. */
async function expectMaskEdge(page: Page) {
  await expect(scene(page)).toHaveAttribute("data-mask-edge", "0.5");
  await page.getByTestId("ladder-mask").click();
  await at(page, "mask");
  await expect(scene(page)).toHaveAttribute("data-mask-edge", "0.5");
  await page.getByTestId("ladder-pattern").click();
  await at(page, "pattern");
  await expect(scene(page)).toHaveAttribute("data-result-version", /^[1-9]/);
  await expect(scene(page)).not.toHaveAttribute("data-mask-edge");
}

test("(12) low에서 3D의 마스크는 장비와 마스크 무늬 단계에서 투과율 50%에 가른다", async ({
  page,
}) => {
  await open(page);
  await expect(scene(page)).toHaveAttribute("data-tier", "low");
  await expectMaskEdge(page);
});

test("(13) high에서도 같은 마스크다", async ({ page }) => {
  await pretendHardwareGpu(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page);
  await expect(scene(page)).toHaveAttribute("data-tier", "high");
  await expectMaskEdge(page);
});

const count = async (page: Page, name: string) =>
  Number(await scene(page).getAttribute(name));

/** 윤곽을 그린 차수와 기호를 남긴 차수 */
async function marks(page: Page) {
  await expect(scene(page)).toHaveAttribute("data-order-images", /^\d+$/);
  return {
    orders: await count(page, "data-orders"),
    images: await count(page, "data-order-images"),
    dots: await count(page, "data-order-dots"),
  };
}

/** 2D의 퓨필 그림이 표시하는 차수 가운데 3D가 그리는 범위에 드는 수 */
async function pupilOrdersInRange(page: Page) {
  await page.getByTestId("screen-2d").click();
  const points = page.locator("[data-testid^='pupil-order-']");
  await expect(points.first()).toBeAttached();
  const places = await points.evaluateAll((elements) =>
    elements.map((e) => e.getAttribute("transform") ?? ""),
  );
  const inRange = places.filter((place) => {
    const match = /translate\(([^,]+),([^)]+)\)/.exec(place);
    if (!match) throw new Error(`차수의 자리를 읽지 못했다: ${place}`);
    const x = (Number(match[1]) - ORIGIN.x) / PX_PER_UNIT;
    const y = (ORIGIN.y - Number(match[2])) / PX_PER_UNIT;
    return Math.hypot(x, y) <= ORDER_LIMIT;
  });
  return Math.min(inRange.length, MAX_ORDERS);
}

test("(14) 기본 조건과 다이폴의 차수는 광원의 윤곽이고 호의 수가 광원과 같다", async ({
  page,
}) => {
  for (const [address, arcs] of [
    ["./", "1"],
    ["./?src=dipole_x", "2"],
  ]) {
    await open(page, address);
    const { orders, images, dots } = await marks(page);
    expect(images, address).toBeGreaterThanOrEqual(1);
    expect(images, address).toBeLessThanOrEqual(orders);
    expect(images + dots, address).toBe(orders);
    await expect(scene(page)).toHaveAttribute("data-source-arcs", arcs);
    await expect(scene(page)).toHaveAttribute("data-order-arcs", arcs);
  }
  expect(await pupilOrdersInRange(page)).toBeGreaterThan(0);
});

test("(15) 이어진 스펙트럼에는 윤곽도 기호도 없다", async ({ page }) => {
  await open(page, "./?p=iso_line");
  await expect(scene(page)).toHaveAttribute("data-order-images", "0");
  await expect(scene(page)).toHaveAttribute("data-order-dots", "0");
  await expect(scene(page)).not.toHaveAttribute("data-order-arcs");
});

for (const [name, address] of [
  ["맨 주소", "./"],
  ["콘택 격자", "./?p=contact_array"],
  ["피치 400 nm", "./?pitch=400"],
]) {
  test(`(16) ${name}에서 윤곽과 기호를 더하면 2D가 표시하는 차수를 잃지 않는다`, async ({
    page,
  }) => {
    await open(page, address);
    const { orders, images, dots } = await marks(page);
    expect(images + dots).toBe(orders);
    if (address !== "./") expect(dots).toBeGreaterThanOrEqual(1);
    expect(await pupilOrdersInRange(page)).toBe(orders);
  });
}

test("(17) high에서도 윤곽의 수와 호의 수는 같다", async ({ page }) => {
  await pretendHardwareGpu(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page, "./?src=dipole_x");
  await expect(scene(page)).toHaveAttribute("data-tier", "high");
  const { orders, images, dots } = await marks(page);
  expect(images).toBeGreaterThanOrEqual(1);
  expect(images + dots).toBe(orders);
  await expect(scene(page)).toHaveAttribute("data-order-arcs", "2");
});

/** 이어진 스펙트럼일 때만 어두운 바탕을 깐다. 밀집 선으로 돌아가면 없다. */
async function expectSpectrumBacking(page: Page) {
  await expect(scene(page)).toHaveAttribute("data-spectrum", "1");
  await expect(scene(page)).toHaveAttribute("data-spectrum-backing", "1");
  await page.getByTestId("preset-radio-dense_ls").click();
  await expect(scene(page)).toHaveAttribute("data-spectrum", "0");
  await expect(scene(page)).not.toHaveAttribute("data-spectrum-backing");
}

test("(18) low에서 고립 선의 스펙트럼 밑에는 어두운 바탕이 있다", async ({
  page,
}) => {
  await open(page, "./?p=iso_line");
  await expect(scene(page)).toHaveAttribute("data-tier", "low");
  await expectSpectrumBacking(page);
});

test("(19) high에서도 같은 바탕이다", async ({ page }) => {
  await pretendHardwareGpu(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page, "./?p=iso_line");
  await expect(scene(page)).toHaveAttribute("data-tier", "high");
  await expectSpectrumBacking(page);
});

// 캔버스 아래의 주석(D-42 L11). 둘째 줄은 많아야 하나이고, 기본 조건에서는 안내가 선다.

const notes = (page: Page) => page.getByTestId("scene-notes");
const noteLines = (page: Page) => notes(page).locator("p");
const secondNote = (page: Page) => noteLines(page).nth(1);
const orientation = (page: Page) =>
  notes(page).getByText(ko["note.orientation"]);
const isofocal = (page: Page) => notes(page).getByText(ko["note.isofocal"]);

/** 인쇄 패턴처럼 부품 라벨이 없는 단계도 연다. */
async function openLevel(page: Page, address: string) {
  await page.goto(address);
  await idle(page);
  await expect(scene(page)).toHaveAttribute("data-result-version", /\d/);
}

/** 둘째 문단이 안내이고, 주석은 화면 안에 온전히 있다. */
async function expectIsofocalLine(page: Page) {
  await expect(secondNote(page)).toHaveText(ko["note.isofocal"]);
  await expect(orientation(page)).toHaveCount(0);
  await expectNotesFit(page, "isofocal");
}

/**
 * 1280×720의 주석은 문단이 둘 이하이고 잘리지 않으며 720 안에서 끝나고 페이지가 스크롤되지 않는다.
 * 문단 하나가 몇 줄인지는 글꼴에 달려 있다. 늘어난 만큼 장면 상자가 줄어 둘의 높이는 늘 576px이다
 * (기준 글꼴에서 544 + 32, D-44).
 */
async function expectNotesFit(page: Page, state: string) {
  await expect(noteLines(page).first()).toContainText(ko["note.conceptual"]);
  expect(await noteLines(page).count(), state).toBeLessThanOrEqual(2);
  expect(
    await noteLines(page).evaluateAll((all) =>
      all
        .filter((p) => p.scrollHeight > p.clientHeight)
        .map((p) => p.textContent),
    ),
    state,
  ).toEqual([]);
  const box = await notes(page).boundingBox();
  const frame = await scene(page).boundingBox();
  if (!box || !frame) throw new Error("주석이나 장면의 상자가 없다");
  expect(box.y + box.height, state).toBeLessThanOrEqual(720);
  expect(frame.height + box.height, state).toBe(576);
  const scroll = await page.evaluate(
    () =>
      document.documentElement.scrollHeight -
      document.documentElement.clientHeight,
  );
  expect(scroll, state).toBe(0);
}

test("(20) 1280×720의 어느 단계와 표시에서도 주석은 문단 둘 이하가 온전히 보이고 스크롤이 없다", async ({
  page,
}) => {
  test.slow();
  await page.setViewportSize({ width: 1280, height: 720 });
  for (const address of [
    "./",
    "./?dose=1.05",
    "./?show=resist",
    "./?show=resist&dose=1.05",
    "./?v=1&at=lens&show=light",
    "./?v=1&at=lens&show=resist",
    "./?at=pattern&show=light",
    "./?at=pattern&show=light&dose=1.05",
    "./?at=pattern&show=resist",
    "./?at=pattern&show=resist&dose=1.05",
  ]) {
    await openLevel(page, address);
    await expectNotesFit(page, address);
  }
  // 렌즈의 주석은 퓨필에 그린 것을 말한다.
  await openLevel(page, "./?v=1&at=lens");
  await expect(secondNote(page)).toHaveText(ko["note.orders"]);
  // 레지스트 표시에서 레이저를 골라도 둘째 줄은 레지스트의 두 문장이다. 설명은 라벨에 남는다.
  await open(page, "./?show=resist");
  await label(page, "laser").click();
  await at(page, "laser");
  await expectNotesFit(page, "resist laser");
  await expect(secondNote(page)).toContainText(ko["note.wall"]);
  await expect(label(page, "laser")).toHaveAccessibleDescription(
    ko["part.laser.desc"]({ lambda: "193" }),
  );
});

/** 조건을 깨는 값 여섯과 다른 프리셋, 한 칸보다 작게 다른 값 둘 */
const NOT_ISOFOCAL = [
  "dose=0.996",
  "cd=60.4",
  "dose=1.05",
  "pitch=130",
  "cd=50",
  "na=1.2",
  "sout=0.8",
  "src=dipole_x",
  "p=iso_line",
];

test("(21) 장비의 빛의 세기 표시에서는 기본 조건일 때만 안내가 방향 주석을 대신한다", async ({
  page,
}) => {
  test.slow();
  for (const address of ["./", "./?z=150", "./?diff=20"]) {
    await openLevel(page, address);
    await expectIsofocalLine(page);
  }
  for (const query of NOT_ISOFOCAL) {
    await openLevel(page, `./?${query}`);
    await expect(secondNote(page), query).toHaveText(ko["note.orientation"]);
    await expect(isofocal(page), query).toHaveCount(0);
  }
  // 마스크 무늬 단계는 방향 주석이다.
  await openLevel(page, "./");
  await page.getByTestId("ladder-mask").click();
  await expect(scene(page)).toHaveAttribute("data-level", "mask");
  await expect(secondNote(page)).toHaveText(ko["note.orientation"]);
  await expect(isofocal(page)).toHaveCount(0);
});

test("(22) 레지스트 표시의 둘째 줄은 레지스트의 두 문장이다", async ({
  page,
}) => {
  test.slow();
  await openLevel(page, "./?show=resist");
  await expect(secondNote(page)).toContainText(ko["note.resist"]);
  await expect(secondNote(page)).toContainText(ko["note.wall"]);
  await expect(orientation(page)).toHaveCount(0);
  await expect(isofocal(page)).toHaveCount(0);
  for (const address of [
    // 렌즈 정거장에서도 웨이퍼의 레지스트가 그려진다. 퓨필의 주석 대신 레지스트의 두 문장이 선다.
    "./?v=1&at=lens&show=resist",
    "./?at=pattern&show=resist",
    "./?at=pattern&show=resist&dose=1.05",
  ]) {
    await openLevel(page, address);
    for (const key of [
      "note.conceptual",
      "note.beam",
      "note.resist",
      "note.wall",
    ] as const) {
      await expect(notes(page), address).toContainText(ko[key]);
    }
    await expect(isofocal(page), address).toHaveCount(0);
    await expect(notes(page), address).not.toContainText(ko["note.orders"]);
    await expectNotesFit(page, address);
  }
});

test("(23) 인쇄 패턴의 빛의 세기 표시에서는 기본 조건일 때만 안내가 둘째 줄이다", async ({
  page,
}) => {
  test.slow();
  for (const query of ["", "&z=150", "&diff=20"]) {
    await openLevel(page, `./?at=pattern&show=light${query}`);
    await expectIsofocalLine(page);
  }
  for (const query of NOT_ISOFOCAL) {
    await openLevel(page, `./?at=pattern&show=light&${query}`);
    await expect(noteLines(page), query).toHaveCount(1);
  }
});

// 안내의 문장이 참인지는 같은 앱의 2D 화면에서 본다(T-02.1-77).

/** 2D 화면을 열고 최종 결과를 알릴 때까지 기다린다. */
async function openFinal(page: Page, query: string) {
  await openAnalysis(page, `./?v=1${query}`);
  await expect(page.locator('p[aria-live="polite"].sr-only')).toHaveText(
    ko["status.done_sr"],
  );
}

/** 인쇄 컨투어의 path에 적힌 좌표(px) */
async function contour(page: Page, query: string) {
  await openFinal(page, query);
  const d = (await page.getByTestId("contour-aerial").getAttribute("d")) ?? "";
  const numbers = (d.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);
  expect(numbers.length, query).toBeGreaterThan(0);
  return numbers;
}

/** 두 좌표 목록이 가장 크게 다른 곳(px). 점의 수가 다르면 무한대다. */
const apart = (a: number[], b: number[]) =>
  a.length === b.length
    ? Math.max(...a.map((v, i) => Math.abs(v - b[i])))
    : Number.POSITIVE_INFINITY;

test("(24) 기본 조건에서 디포커스와 확산 길이는 컨투어의 자리를 0.5 px보다 많이 옮기지 않는다", async ({
  page,
}) => {
  test.slow();
  const focused = await contour(page, "");
  for (const query of ["&z=100", "&z=-100", "&z=150", "&z=-150", "&diff=20"]) {
    expect(
      apart(await contour(page, query), focused),
      query,
    ).toBeLessThanOrEqual(0.5);
  }
  // 조건 밖(도즈 1.10)에서는 옮긴다.
  const dosed = await contour(page, "&dose=1.1");
  expect(apart(await contour(page, "&dose=1.1&z=150"), dosed)).toBeGreaterThan(
    1,
  );
});

/**
 * 대비가 뒤집히는 디포커스(nm). 2D 화면에서 150부터 10씩 옮겨 선의 가운데가 가장 밝아지는 첫 값을
 * 잰 것이다. `note.isofocal`의 문장에 적힌 수다.
 */
const REVERSAL_NM = 190;

test("(25) 문장에 적힌 디포커스에서 + 쪽과 − 쪽 모두 대비가 뒤집힌다", async ({
  page,
}) => {
  test.slow();
  expect(ko["note.isofocal"]).toContain(`±${REVERSAL_NM} nm`);
  const inside = REVERSAL_NM - 10;
  for (const [z, extreme] of [
    [0, "stat-min"],
    [inside, "stat-min"],
    [-inside, "stat-min"],
    [REVERSAL_NM, "stat-max"],
    [-REVERSAL_NM, "stat-max"],
  ] as const) {
    await openFinal(page, `&z=${z}`);
    const center = page.getByTestId("stat-center");
    await expect(center).toHaveText(/\d\.\d{4}/);
    await expect(page.getByTestId(extreme), `z=${z}`).toHaveText(
      await center.innerText(),
    );
  }
});

// 안내는 최종 결과를 두고 잰 말이다(`compute/wasm.isofocal.test.ts`). 기본 조건의 밀집 L/S는 미리보기도
// 최종과 같은 광원점을 쓰므로, 디포커스를 끄는 동안의 컨투어에도 같은 말이 선다. 이것이 깨지면 안내가
// 재지 않은 미리보기 컨투어 위에 서게 된다.
test("(26) 기본 조건에서 디포커스를 끄는 동안에도 안내가 서고 결과는 미리보기가 아니다", async ({
  page,
}) => {
  await openLevel(page, "./");
  await expectIsofocalLine(page);
  const status = scene(page).getByTestId("result-status");
  await expect(status).toHaveAttribute("data-quality", "final");
  // 잠깐 스친 미리보기도 놓치지 않게 바뀐 값을 모두 적는다.
  await status.evaluate((el) => {
    const seen: (string | null)[] = [el.getAttribute("data-quality")];
    Object.assign(window, { __quality: seen });
    new MutationObserver(() => {
      seen.push(el.getAttribute("data-quality"));
    }).observe(el, { attributes: true, attributeFilter: ["data-quality"] });
  });
  const version = async () =>
    Number(await scene(page).getAttribute("data-result-version"));
  const before = await version();

  const slider = page.getByTestId("control-defocus-slider");
  const thumb = slider.getByRole("slider");
  await thumb.scrollIntoViewIfNeeded();
  const track = await slider.boundingBox();
  const knob = await thumb.boundingBox();
  if (!track || !knob)
    throw new Error("디포커스 슬라이더의 위치를 읽지 못했다");
  const x = knob.x + knob.width / 2;
  const y = knob.y + knob.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + track.width * 0.2, y, { steps: 10 });

  // 누른 채다. 장면이 끄는 도중의 결과를 그렸고, 안내는 그대로다.
  await expect.poll(version).toBeGreaterThan(before);
  await expect(page.getByTestId("control-defocus-input")).not.toHaveValue("0");
  await expectIsofocalLine(page);
  await page.mouse.up();
  await expect(status).toHaveAttribute("data-quality", "final");

  const seen = await page.evaluate(
    () => (window as unknown as { __quality: string[] }).__quality,
  );
  expect(seen).not.toContain("preview");
  await expectIsofocalLine(page);
});
