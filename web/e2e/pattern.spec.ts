import { expect, type Locator, type Page, test } from "@playwright/test";
import { ko } from "../src/i18n/ko";
import { pretendHardwareGpu } from "./renderer";

// nm 축척의 두 단계: 마스크 무늬와 인쇄 패턴(SCN-05, SCN-02). 픽셀이 아니라 장면 상자의 `data-*`와
// DOM의 글자, 자리를 본다. 방향(2D와 3D)은 Vitest(`scene/orientation.test.ts`)가 본다.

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
const inScene = (page: Page, id: string) => scene(page).getByTestId(id);
const attr = async (page: Page, name: string) =>
  (await scene(page).getAttribute(name)) ?? "";
const count = async (page: Page, name: string) =>
  Number(await attr(page, name));
const version = (page: Page) => count(page, "data-result-version");

async function open(page: Page, address: string) {
  await page.goto(address);
  await expect(scene(page)).toHaveAttribute("data-camera", "idle");
  await expect(scene(page)).toHaveAttribute("data-result-version", /^[1-9]/);
}

/** 사다리로 단계를 옮기고 그 단계의 첫 그림을 기다린다. */
async function goTo(page: Page, level: "mask" | "pattern") {
  await page.getByTestId(`ladder-${level}`).click();
  await expect(scene(page)).toHaveAttribute("data-level", level);
  await expect(scene(page)).toHaveAttribute("data-camera", "idle");
  await expect(inScene(page, `dim-${level}-bar`)).toBeVisible();
}

/** 값을 바꾸고 장면이 그 결과를 그릴 때까지 기다린다. */
async function redraw(page: Page, change: () => Promise<unknown>) {
  const before = await version(page);
  await change();
  await expect.poll(() => version(page)).toBeGreaterThan(before);
}

async function commit(page: Page, field: string, value: string) {
  const input = page.getByTestId(`control-${field}-input`);
  await input.fill(value);
  await input.press("Enter");
}

async function box(locator: Locator) {
  const rect = await locator.boundingBox();
  if (!rect) throw new Error("상자가 없다");
  return rect;
}

/** 라벨의 글자에서 nm 앞의 수 */
const nm = (text: string) => Number(/([\d.]+) nm/.exec(text)?.[1]);

test("(1) 인쇄 패턴 단계에 컨투어, 타깃, 상태 칩 아래의 범례가 있다", async ({
  page,
}) => {
  await open(page, "./?at=pattern");
  await expect(scene(page)).toHaveAttribute("data-level", "pattern");
  expect(await count(page, "data-contour-lines")).toBeGreaterThan(0);
  expect(await count(page, "data-target-lines")).toBeGreaterThan(0);
  // 그리지 않는 것은 0이 아니라 없다.
  await expect(scene(page)).not.toHaveAttribute("data-orders", /.*/);
  await expect(scene(page)).not.toHaveAttribute("data-source-arcs", /.*/);
  await expect(scene(page)).not.toHaveAttribute("data-spectrum", /.*/);

  const legend = inScene(page, "legend-aerial");
  await expect(legend).toBeVisible();
  const frame = await box(scene(page));
  const chip = await box(inScene(page, "result-status"));
  const bar = await box(legend);
  expect(bar.y).toBeGreaterThan(chip.y + chip.height);
  expect(bar.x).toBeGreaterThan(frame.x + frame.width / 2);
  expect(bar.y + bar.height).toBeLessThan(frame.y + frame.height);
  // 범례는 아래 줄의 시점 버튼에 닿지 않는다.
  const buttons = await box(inScene(page, "view-buttons"));
  const max = await box(inScene(page, "legend-over-label"));
  expect(
    bar.x + bar.width <= buttons.x || bar.y + bar.height <= buttons.y,
  ).toBe(true);
  expect(max.x + max.width).toBeLessThanOrEqual(frame.x + frame.width);
  // 낮은 막대에서도 "이상"이 1.0 눈금의 숫자와 겹치지 않는다.
  const one = await box(legend.getByText("1.0", { exact: true }));
  expect(max.y + max.height <= one.y || one.x + one.width <= max.x).toBe(true);
});

test("(2) 바닥 치수선의 글자가 2D aerial의 스케일 바와 같다", async ({
  page,
}) => {
  await open(page, "./?at=pattern");
  const label = inScene(page, "dim-pattern-bar");
  await expect(label).toBeVisible();
  const text = await label.innerText();
  await page.getByTestId("screen-2d").click();
  await expect(page.getByTestId("scalebar-aerial")).toHaveText(text);
});

test("(3) 마스크 무늬의 치수선은 레티클 위의 nm라 배율만큼 크다", async ({
  page,
}) => {
  await open(page, "./?at=pattern");
  const wafer = nm(await inScene(page, "dim-pattern-bar").innerText());
  await goTo(page, "mask");
  const label = inScene(page, "dim-mask-bar");
  // 기본 광학의 배율은 4다(배지가 말한다).
  await expect(page.getByTestId("scale-note")).toHaveText(
    ko["scale.note.mask"]({ m: "4" }),
  );
  await expect(label).toHaveText(
    ko["dim.mask_bar"]({ len: String(4 * wafer) }),
  );
  await expect(inScene(page, "dim-pattern-bar")).toHaveCount(0);
  await expect(inScene(page, "legend-aerial")).toHaveCount(0);
  await expect(scene(page)).toHaveAttribute("data-contour-lines", "0");
  await expect(scene(page)).not.toHaveAttribute("data-target-lines", /.*/);
});

test("(4) 도즈나 확산 길이를 바꾸면 새 결과를 그린다", async ({ page }) => {
  await open(page, "./?at=pattern");
  await redraw(page, () => commit(page, "dose", "1.05"));
  await redraw(page, () => commit(page, "diffusion", "10"));
});

test("(5) 레지스트로 바꾸면 범례가 없어지고 폴리곤을 그린다", async ({
  page,
}) => {
  await open(page, "./?at=pattern");
  const targets = await count(page, "data-target-lines");
  expect(targets).toBeGreaterThan(0);
  await inScene(page, "show-resist").click();
  await expect(inScene(page, "legend-aerial")).toHaveCount(0);
  await expect
    .poll(() => count(page, "data-resist-polygons"))
    .toBeGreaterThan(0);
  // 타깃은 레지스트 윗면에 놓인다(02.1-18). 빛의 세기 표시와 같은 수다.
  await expect(scene(page)).toHaveAttribute(
    "data-target-lines",
    String(targets),
  );
  await inScene(page, "show-light").click();
  await expect(inScene(page, "legend-aerial")).toBeVisible();
  await expect.poll(() => count(page, "data-target-lines")).toBeGreaterThan(0);
});

test("(6) 위에서 보기에서도 치수선의 라벨이 장면 안에 남는다", async ({
  page,
}) => {
  await open(page, "./?at=pattern");
  await inScene(page, "view-top").click();
  await expect(scene(page)).toHaveAttribute("data-polar", "2.0");
  await expect(scene(page)).toHaveAttribute("data-camera", "idle");
  const label = inScene(page, "dim-pattern-bar");
  await expect(label).toBeVisible();
  const frame = await box(scene(page));
  const rect = await box(label);
  expect(rect.x).toBeGreaterThanOrEqual(frame.x);
  expect(rect.x + rect.width).toBeLessThanOrEqual(frame.x + frame.width);
  expect(rect.y).toBeGreaterThanOrEqual(frame.y);
  expect(rect.y + rect.height).toBeLessThanOrEqual(frame.y + frame.height);
});

test("(7) 고립 라인의 창은 관심 영역이고 배지가 그 크기를 말한다", async ({
  page,
}) => {
  await open(page, "./?at=pattern&p=iso_line");
  await expect(scene(page)).toHaveAttribute(
    "data-resist-window",
    "-600,600,-600,600",
  );
  await expect(page.getByTestId("scale-note")).toContainText(
    "가로 1200 nm × 세로 1200 nm",
  );
});

test("(8) 계산되지 않는 값이면 인쇄 패턴 단계도 그렇게 말한다", async ({
  page,
}) => {
  await open(page, "./?at=pattern");
  await commit(page, "na", "2");
  await expect(scene(page)).toHaveAttribute(
    "data-result-state",
    "not-computed",
  );
  await expect(inScene(page, "badge-not-computed")).toBeVisible();
  await expect(scene(page)).toHaveAttribute("data-contour-lines", "0");
  await expect(scene(page)).toHaveAttribute("data-target-lines", "0");
});

for (const tier of ["low", "high"] as const) {
  test(`(9) 두 nm 단계를 열 번 오가도 텍스처와 형상의 수가 늘지 않는다(${tier})`, async ({
    page,
  }) => {
    test.slow();
    if (tier === "high") {
      await pretendHardwareGpu(page);
      // 전환이 없어야 느린 프레임의 측정이 화질을 낮추지 않는다.
      await page.emulateMedia({ reducedMotion: "reduce" });
    }
    await open(page, "./?at=pattern");
    await expect(scene(page)).toHaveAttribute("data-tier", tier);
    const memory = async () => [
      await attr(page, "data-gl-textures"),
      await attr(page, "data-gl-geometries"),
    ];
    await expect(inScene(page, "dim-pattern-bar")).toBeVisible();
    const first = await memory();
    expect(Number(first[0])).toBeGreaterThan(0);
    expect(Number(first[1])).toBeGreaterThan(0);
    const roundTrip = async () => {
      await goTo(page, "mask");
      await goTo(page, "pattern");
    };
    await roundTrip();
    // 마스크 판은 조명을 받는 재질이라, 처음 그릴 때 three가 내부 조명 표(dfgLUT) 텍스처 하나를 올리고
    // 계속 든다. 그 하나를 뺀 나머지는 처음 도착했을 때의 값이다.
    const warm = [String(Number(first[0]) + 1), first[1]];
    await expect.poll(memory).toEqual(warm);
    for (let i = 0; i < 9; i++) await roundTrip();
    await expect.poll(memory).toEqual(warm);
    await expect(scene(page)).toHaveAttribute("data-tier", tier);
  });
}

test("(10) 콘택 홀은 기본 도즈에서 컨투어 없이 그 사실을 말하고 도즈를 올리면 열린다", async ({
  page,
}) => {
  await open(page, "./?at=pattern&p=contact_array");
  await expect(scene(page)).toHaveAttribute("data-contour-lines", "0");
  expect(await count(page, "data-target-lines")).toBeGreaterThan(0);
  await expect(inScene(page, "scene-message")).toBeVisible();
  await redraw(page, () => commit(page, "dose", "1.5"));
  expect(await count(page, "data-contour-lines")).toBeGreaterThan(0);
  await expect(inScene(page, "scene-message")).toHaveCount(0);
});

test("(11) 1280×720에서 두 nm 단계에 페이지 세로 스크롤이 없다", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await open(page, "./?at=pattern");
  for (const level of ["mask", "pattern"] as const) {
    await goTo(page, level);
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollHeight -
          document.documentElement.clientHeight,
      ),
      level,
    ).toBe(0);
  }
});

for (const [width, height, place] of [
  [800, 500, "below"],
  [390, 844, "below"],
  [800, 900, "over"],
] as const) {
  test(`(12) ${width}×${height}에서 범례는 다른 겹침을 덮지 않는다(${place})`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await open(page, "./?at=pattern");
    const legend = page.getByTestId("legend-aerial");
    await expect(legend).toBeVisible();
    await expect(legend).toHaveCount(1);
    const frame = await box(scene(page));
    const bar = await box(legend);
    if (place === "below") {
      // 장면 상자가 낮거나 좁으면 상자 아래에 둔다(02.1-UI-SPEC "다른 폭").
      expect(bar.y).toBeGreaterThanOrEqual(frame.y + frame.height);
    } else {
      const buttons = await box(inScene(page, "view-buttons"));
      expect(bar.y + bar.height).toBeLessThanOrEqual(buttons.y);
      expect(bar.y + bar.height).toBeLessThan(frame.y + frame.height);
    }
  });
}

/** GPU에 올라간 것의 수와 가장 새 셰이더 프로그램의 번호 */
const gpu = async (page: Page) => ({
  textures: await attr(page, "data-gl-textures"),
  geometries: await attr(page, "data-gl-geometries"),
  programs: await attr(page, "data-gl-programs"),
  serial: await attr(page, "data-gl-program-serial"),
});

for (const level of ["mask", "pattern"] as const) {
  test(`(12) 피치를 200 nm 위에서 바꿔도 셰이더를 다시 컴파일하지 않는다(${level})`, async ({
    page,
  }) => {
    // 200 nm를 넘으면 창이 피치를 따라 넓어진다. 치수선의 두 끝과 점선의 칸이 결과마다 달라진다.
    await open(page, `./?at=${level}&pitch=240`);
    const bar = inScene(page, `dim-${level}-bar`);
    await expect(bar).toBeVisible();
    // 처음 한 번은 새 상태(미리보기의 테두리, 창의 크기)의 것을 올린다.
    await redraw(page, () => commit(page, "pitch", "260"));
    const window = await attr(page, "data-resist-window");
    await expect.poll(async () => (await gpu(page)).serial).toMatch(/^\d+$/);
    await page.waitForTimeout(300);
    const before = await gpu(page);

    for (const pitch of ["280", "300", "270"]) {
      await redraw(page, () => commit(page, "pitch", pitch));
    }
    await page.waitForTimeout(300);
    expect(await gpu(page)).toEqual(before);
    // 창이 실제로 바뀌었다(마스크 무늬에는 컨투어의 창이 없다).
    if (level === "pattern") {
      expect(await attr(page, "data-resist-window")).not.toBe(window);
    }
  });
}
