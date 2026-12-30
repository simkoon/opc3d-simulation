import { expect, type Page, test } from "@playwright/test";
import { ORIGIN, PX_PER_UNIT } from "../src/render/pupil";
import { MAX_ORDERS, ORDER_LIMIT } from "../src/scene/orders";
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
