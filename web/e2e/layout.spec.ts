import { expect, type Page, test } from "@playwright/test";
import { ko } from "../src/i18n/ko";
import { openAnalysis } from "./open";

// 촘촘한 컨트롤과 1280 x 720 배치의 e2e(UX-01, UX-02, UX-03). Desktop Chrome은 1280 x 720이고
// pointer: fine이다. 터치는 hasTouch와 isMobile로 만든다. 고정 sleep을 쓰지 않는다.

const PRESETS = [
  "dense_ls",
  "iso_line",
  "line_end",
  "contact_array",
  "l_shape",
] as const;

/** 1280 x 720에서 컨트롤과 두 패널이 끝나야 하는 y. 헤더와 단계 띠가 들어온 화면 전체의 높이다. */
const FOLD = 720;

/** 워커로 보낸 메시지 수를 세는 창. */
type Probed = Window & { __posted: number };

let consoleErrors: string[] = [];

test.beforeEach(async ({ page }) => {
  consoleErrors = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(String(err)));
  await page.addInitScript(() => {
    (window as unknown as Probed).__posted = 0;
    const send = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (...args: unknown[]) {
      (window as unknown as Probed).__posted += 1;
      send.apply(this, args as Parameters<typeof send>);
    };
  });
  await openAnalysis(page, "./");
  await expect(page.getByTestId("stat-center")).toHaveText(/\d\.\d{4}/);
});

test.afterEach(() => {
  expect(consoleErrors).toEqual([]);
});

async function box(page: Page, testId: string) {
  const b = await page.getByTestId(testId).boundingBox();
  if (!b) throw new Error(`${testId}의 위치를 알 수 없다`);
  return b;
}

const posted = (page: Page) =>
  page.evaluate(() => (window as unknown as Probed).__posted);

test("(1) 프리셋 다섯 개가 한 줄의 라디오이고 이름과 설명을 가진다", async ({
  page,
}) => {
  const tops = new Set<number>();
  for (const id of PRESETS) {
    const item = page.getByTestId(`preset-radio-${id}`);
    await expect(item).toHaveRole("radio");
    await expect(item).toHaveAccessibleName(ko[`preset.${id}.name`]);
    await expect(item).toHaveAccessibleDescription(ko[`preset.${id}.desc`]);
    const b = await box(page, `preset-radio-${id}`);
    expect(b.height, id).toBe(40);
    tops.add(b.y);
  }
  expect(tops.size).toBe(1);
});

test("(2) 마우스를 올리면 툴팁에 이름과 설명이 나온다", async ({ page }) => {
  await page.getByTestId("preset-radio-iso_line").hover();
  const tip = page.getByRole("tooltip");
  await expect(tip).toContainText(ko["preset.iso_line.name"]);
  await expect(tip).toContainText(ko["preset.iso_line.desc"]);
});

test("(3) 고른 프리셋의 이름과 톤이 아이콘 줄 아래에 글자로 남는다", async ({
  page,
}) => {
  for (const id of ["dense_ls", "contact_array"] as const) {
    await page.getByTestId(`preset-radio-${id}`).click();
    const tone = page.getByTestId(`preset-tone-${id}`);
    await expect(tone).toBeVisible();
    // 이름은 톤과 같은 줄에 있다.
    await expect(tone.locator("..")).toContainText(ko[`preset.${id}.name`]);
    const row = await box(page, `preset-radio-${id}`);
    expect((await box(page, `preset-tone-${id}`)).y).toBeGreaterThanOrEqual(
      row.y + row.height,
    );
  }
  // 고르지 않은 프리셋의 톤은 그리지 않는다.
  await expect(page.getByTestId("preset-tone-dense_ls")).toHaveCount(0);
});

test("(4) 기본값이면 세 되돌리기는 aria-disabled이고 포커스는 받으며 요청이 나가지 않는다", async ({
  page,
}) => {
  for (const id of [
    "controls-reset",
    "optics-reset",
    "resist-reset",
  ] as const) {
    const reset = page.getByTestId(id);
    await expect(reset).toHaveAttribute("aria-disabled", "true");
    await reset.focus();
    await expect(reset).toBeFocused();
    const before = await posted(page);
    // Playwright는 aria-disabled를 비활성으로 보고 기다리므로 force로 실제 클릭을 보낸다.
    await reset.click({ force: true });
    await reset.press("Enter");
    await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => done(null))),
    );
    expect(await posted(page), id).toBe(before);
  }
});

test("(5) 값을 바꾸면 그 묶음의 되돌리기만 켜지고 누르면 다시 꺼진다", async ({
  page,
}) => {
  const dims = page.getByTestId("controls-reset");
  const optics = page.getByTestId("optics-reset");
  const cd = page.getByTestId("control-cd-input");
  await cd.fill("61");
  await cd.press("Enter");
  await expect(dims).not.toHaveAttribute("aria-disabled", "true");
  await expect(optics).toHaveAttribute("aria-disabled", "true");
  await dims.click();
  await expect(cd).toHaveValue("60");
  await expect(dims).toHaveAttribute("aria-disabled", "true");
});

test("(6) 컨트롤 한 줄은 44px이고 되돌리기가 제목 줄을 늘리지 않는다", async ({
  page,
}) => {
  const pitch = await box(page, "control-pitch-slider");
  const cd = await box(page, "control-cd-slider");
  expect(cd.y - pitch.y).toBe(44);
  expect(cd.height).toBe(24);
  const input = await box(page, "control-cd-input");
  expect([input.width, input.height]).toEqual([64, 24]);
  const title = await page
    .getByTestId("controls-reset")
    .evaluate((el) => el.parentElement?.getBoundingClientRect().height);
  expect(title).toBe(20);
});

test("(7) 고정 치수는 마스크 패널의 마스크 톤 옆에 있다", async ({ page }) => {
  const tone = await box(page, "mask-tone");
  const fixed = await box(page, "fixed-dims");
  const mask = await box(page, "plot-mask");
  expect(fixed.y).toBeGreaterThanOrEqual(mask.y + mask.height);
  expect(Math.abs(fixed.y - tone.y)).toBeLessThan(1);
  expect(fixed.x).toBeGreaterThanOrEqual(tone.x + tone.width);
});

/** 누르는 요소 가운데 높이가 44px보다 낮은 것 */
async function smallTargets(page: Page): Promise<string[]> {
  return page
    .locator("button, input, a[href], [data-testid$='-slider']")
    .evaluateAll((els) =>
      els
        .map((el) => ({
          id: el.getAttribute("data-testid") ?? el.textContent ?? el.tagName,
          h: el.getBoundingClientRect().height,
        }))
        .filter((t) => t.h > 0 && t.h < 44)
        .map((t) => `${t.id}: ${t.h}`),
    );
}

test.describe("터치 390px", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });

  test("(8) 버튼, 입력, 슬라이더의 누르는 높이가 44px 이상이다", async ({
    page,
  }) => {
    await expect(page.getByTestId("control-cd-slider")).toBeVisible();
    expect(await smallTargets(page)).toEqual([]);
    expect((await box(page, "preset-radio-dense_ls")).height).toBe(48);
    // 방향 버튼과 열림각까지 있는 형태에서도 같다.
    await page.getByTestId("illum-quadrupole").click();
    await expect(page.getByTestId("orient-quasar")).toBeVisible();
    expect((await box(page, "illum-quadrupole")).height).toBe(56);
    expect((await box(page, "orient-quasar")).height).toBe(44);
    expect(await smallTargets(page)).toEqual([]);
    expect(await overflowX(page)).toBeLessThanOrEqual(0);
  });
});

test.describe("터치 1280px", () => {
  test.use({ hasTouch: true, isMobile: true });

  test("(9) 넓은 화면이라도 터치면 넉넉한 크기다", async ({ page }) => {
    await expect(page.getByTestId("control-cd-slider")).toBeVisible();
    expect(await smallTargets(page)).toEqual([]);
  });
});

/** 요소의 아래쪽 y */
const bottom = async (page: Page, testId: string) => {
  const b = await box(page, testId);
  return b.y + b.height;
};

const controlInputs = (page: Page) =>
  page.locator("aside [data-testid^='control-'][data-testid$='-input']");

/** 광학의 마지막 컨트롤(도즈)의 아래쪽 y. 그 아래의 레지스트 묶음은 다이폴과 쿼드러폴에서 접힌다. */
const opticsBottom = (page: Page) => bottom(page, "control-dose-input");

const overflowX = (page: Page) =>
  page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );

test("(10) 1280 x 720: 사이드바의 컨트롤과 두 패널, 통계가 스크롤 없이 보인다", async ({
  page,
}) => {
  for (const id of ["plot-mask", "plot-aerial"] as const) {
    const plot = await box(page, id);
    expect(plot.width, id).toBeGreaterThanOrEqual(320);
    expect(plot.height, id).toBe(plot.width);
  }
  // 사이드바는 안에서 스크롤되므로 상자가 아니라 광학의 마지막 컨트롤을 잰다. 컨트롤이 가장 많은
  // 쿼드러폴에서도 같다.
  expect(await opticsBottom(page)).toBeLessThanOrEqual(FOLD);
  // 기본 구성에서는 레지스트 묶음까지, 곧 사이드바의 끝이 접힘선 위다.
  const group = await box(page, "control-diffusion-input");
  expect(group.y).toBeGreaterThan(await opticsBottom(page));
  const resist = await page.locator("#resist-group").boundingBox();
  if (!resist) throw new Error("레지스트 묶음의 위치를 알 수 없다");
  console.info(`sidebar end: ${resist.y + resist.height}px`);
  expect(resist.y + resist.height).toBeLessThanOrEqual(FOLD);
  await page.getByTestId("illum-quadrupole").click();
  await expect(page.getByTestId("control-pole_angle-input")).toBeVisible();
  expect(await opticsBottom(page)).toBeLessThanOrEqual(FOLD);
  expect((await box(page, "illum-quadrupole")).height).toBe(40);
  expect((await box(page, "orient-quasar")).height).toBe(28);
  expect(await bottom(page, "stats-anchor")).toBeLessThanOrEqual(FOLD);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  expect(await overflowX(page)).toBeLessThanOrEqual(0);
});

test("(11) 1280 x 720: 헤더 40px, 사이드바 320px, 패널 448px, 슬라이더가 남는 폭을 쓴다", async ({
  page,
}) => {
  expect((await page.locator("header").boundingBox())?.height).toBe(40);
  // 슬라이더 + 8 + 숫자 칸 64 + 8 + 단위 20 = 320
  expect((await box(page, "control-cd-slider")).width).toBe(220);
  expect((await box(page, "control-na-slider")).width).toBe(220);
  const preset = await box(page, "preset-radio-dense_ls");
  expect(preset.x).toBe(16);
  expect(preset.width).toBeGreaterThanOrEqual(60);
  // 히트맵 패널만 센다. 컷라인 그래프 패널도 읽기값 줄을 가지므로 따로 잰다.
  const widths = await page
    .locator(
      "main section:has([data-testid^='readout-']:not([data-testid='readout-cutline']))",
    )
    .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().width));
  expect(widths).toEqual([448, 448]);
  const graph = page.locator(
    "main section:has([data-testid='readout-cutline'])",
  );
  expect((await graph.boundingBox())?.width).toBe(448);
  expect((await box(page, "plot-aerial")).width).toBe(334);
});

test("(12) 1920 x 1080: 본문은 1440px를 넘지 않고 가운데에 있다", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  const main = await page.locator("main").boundingBox();
  if (!main) throw new Error("본문의 위치를 알 수 없다");
  expect(main.width).toBe(1440);
  expect(main.x).toBe((1920 - 1440) / 2);
  await expect
    .poll(async () => (await box(page, "plot-aerial")).width)
    .toBe(414);
});

test("(13) 1000과 900px에서는 두 패널이 나란하고 899px에서는 한 열이다", async ({
  page,
}) => {
  for (const [width, plot] of [
    [1000, 362],
    [900, 312],
  ]) {
    await page.setViewportSize({ width, height: 900 });
    const mask = await box(page, "plot-mask");
    const aerial = await box(page, "plot-aerial");
    expect(mask.y, `${width}px`).toBe(aerial.y);
    expect(aerial.width, `${width}px`).toBe(plot);
    // 사이드바는 두 열이다. 왼쪽이 패턴과 치수, 오른쪽이 광학이다.
    const cd = await box(page, "control-cd-slider");
    const na = await box(page, "control-na-slider");
    expect(na.x, `${width}px`).toBeGreaterThan(cd.x + cd.width);
    expect(await overflowX(page)).toBeLessThanOrEqual(0);
  }
  await page.setViewportSize({ width: 899, height: 900 });
  const mask = await box(page, "plot-mask");
  const aerial = await box(page, "plot-aerial");
  expect(aerial.y).toBeGreaterThanOrEqual(mask.y + mask.height);
  expect(aerial.x).toBe(mask.x);
  expect(aerial.width).toBeLessThanOrEqual(480);
});

test("(14) 창 높이 600px에서도 플롯은 280px 이상이고 사이드바가 화면에 남는다", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await expect
    .poll(async () => (await box(page, "plot-aerial")).width)
    .toBe(280);
  await page.evaluate(() =>
    window.scrollTo(0, document.documentElement.scrollHeight),
  );
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  await expect(page.getByTestId("preset-radio-dense_ls")).toBeInViewport({
    ratio: 1,
  });
  await expect(page.getByTestId("control-na-input")).toBeInViewport({
    ratio: 1,
  });
});

test("(15) 360px에서 가로 스크롤이 없고 플롯이 보인다", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await expect(page.getByTestId("plot-aerial")).toBeVisible();
  await expect
    .poll(async () => (await box(page, "plot-aerial")).width)
    .toBe(214);
  expect(await overflowX(page)).toBeLessThanOrEqual(0);
});

test("(16) 문서 제목이 사전의 app.title과 같다", async ({ page }) => {
  await expect(page).toHaveTitle(ko["app.title"]);
  const source = await (await page.request.get("./")).text();
  expect(source).toContain(`<title>${ko["app.title"]}</title>`);
});

test("(17) 광학 조건 구역은 본문 맨 아래의 두 열이고 입력 요소가 없다", async ({
  page,
}) => {
  const conditions = await box(page, "conditions-panel");
  const compute = await box(page, "compute-info");
  expect(conditions.y).toBe(compute.y);
  expect(conditions.y).toBeGreaterThanOrEqual(
    (await bottom(page, "stats-anchor")) + 24,
  );
  await expect(
    page.getByTestId("conditions-panel").locator("input, button"),
  ).toHaveCount(0);
});

/** 요소를 누른 채의 transform을 읽고, 누름이 동작이 되지 않게 밖에서 뗀다. */
async function transformWhilePressed(page: Page, testId: string) {
  const b = await box(page, testId);
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  const target = page.getByTestId(testId);
  // 전환(160ms)이 끝날 때까지 기다린다.
  await expect
    .poll(() => target.evaluate((el) => el.getAnimations().length))
    .toBe(0);
  const value = await target.evaluate((el) => getComputedStyle(el).transform);
  await page.mouse.move(2, 2);
  await page.mouse.up();
  return value;
}

test("(18) 누르면 0.97로 눌리고 aria-disabled와 움직임 줄이기에서는 눌리지 않는다", async ({
  page,
}) => {
  const pressed = "matrix(0.97, 0, 0, 0.97, 0, 0)";
  for (const id of [
    "view-full",
    "preset-radio-iso_line",
    "illum-conventional",
  ]) {
    expect(await transformWhilePressed(page, id), id).toBe(pressed);
  }
  expect(await transformWhilePressed(page, "controls-reset")).toBe("none");
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(await transformWhilePressed(page, "view-full")).toBe("none");
});

test("(19) 강제 색 모드에서 선택 테두리와 슬라이더 트랙이 남는다", async ({
  page,
}) => {
  await page.emulateMedia({ forcedColors: "active" });
  await expect(page.getByTestId("preset-radio-dense_ls")).toHaveCSS(
    "border-top-width",
    "2px",
  );
  await expect(page.getByTestId("view-roi")).toHaveCSS(
    "border-top-width",
    "2px",
  );
  await expect(page.getByTestId("illum-annular")).toHaveCSS(
    "border-top-width",
    "2px",
  );
  // 트랙과 채워진 구간이 바탕과 같은 색이 되면 슬라이더가 사라진다.
  const colors = await page.getByTestId("control-cd-slider").evaluate((el) => {
    const bg = (e: Element) => getComputedStyle(e).backgroundColor;
    const track = el.firstElementChild as Element;
    return {
      canvas: bg(document.body),
      track: bg(track),
      range: bg(track.firstElementChild as Element),
    };
  });
  expect(colors.track).not.toBe(colors.canvas);
  expect(colors.range).not.toBe(colors.canvas);
});

test("(20) 1280 x 720: 쿼드러폴에 오류 문장이 있어도 패널은 그대로이고 컨트롤에 닿는다", async ({
  page,
}) => {
  await page.getByTestId("illum-quadrupole").click();
  const angle = page.getByTestId("control-pole_angle-input");
  await angle.fill("100");
  await angle.press("Enter");
  const error = page.getByTestId("control-pole_angle-error");
  await expect(error).toBeVisible();

  // 길어진 만큼은 사이드바가 안에서 받는다. 가로로는 넘치지 않는다.
  const aside = page.locator("aside");
  expect(
    await aside.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(0);
  const side = await aside.boundingBox();
  if (!side) throw new Error("사이드바의 위치를 알 수 없다");
  const sentence = await box(page, "control-pole_angle-error");
  expect(sentence.x).toBeGreaterThanOrEqual(side.x);
  expect(sentence.x + sentence.width).toBeLessThanOrEqual(side.x + side.width);
  expect(await bottom(page, "stats-anchor")).toBeLessThanOrEqual(FOLD);
  expect(await overflowX(page)).toBeLessThanOrEqual(0);

  // 문장이 붙으면 마지막 컨트롤이 접힘선 아래로 내려갈 수 있다. 넘치는 만큼은 사이드바가 안에서
  // 스크롤해 받는다(02-UI-SPEC). 창을 낮춰 실제로 넘치게 하고 확인한다.
  await page.setViewportSize({ width: 1280, height: 600 });
  await expect
    .poll(() => aside.evaluate((el) => el.scrollHeight - el.clientHeight))
    .toBeGreaterThan(0);
  await controlInputs(page).last().scrollIntoViewIfNeeded();
  await expect(controlInputs(page).last()).toBeInViewport({ ratio: 1 });
  expect(await aside.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
});

test("(21) 1280 x 720: 도즈 설명 줄까지 접힘선 위에 있다", async ({ page }) => {
  await expect(page.getByTestId("dose-hint")).toBeVisible();
  expect(await bottom(page, "dose-hint")).toBeLessThanOrEqual(FOLD);
  await page.getByTestId("illum-quadrupole").click();
  await expect(page.getByTestId("control-pole_angle-input")).toBeVisible();
  expect(await bottom(page, "dose-hint")).toBeLessThanOrEqual(FOLD);
});

test("(22) 컷라인 그래프는 aerial 패널 아래, 광학 조건 위에 있다", async ({
  page,
}) => {
  // 1280px에서는 오른쪽 칸, 800px에서는 한 열이다.
  const heat = await box(page, "plot-aerial");
  expect((await box(page, "plot-cutline")).x).toBe(heat.x);
  for (const width of [1280, 800]) {
    await page.setViewportSize({ width, height: 900 });
    const graph = await box(page, "plot-cutline");
    expect(graph.y, `${width}px`).toBeGreaterThan(
      await bottom(page, "stats-anchor"),
    );
    expect(await bottom(page, "threshold-explain")).toBeLessThan(
      (await box(page, "conditions-panel")).y,
    );
    expect(await overflowX(page)).toBeLessThanOrEqual(0);
  }
});

test("(23) 퓨필 패널은 900px 이상에서 그래프 왼쪽에 나란하고 좁으면 그래프 다음이다", async ({
  page,
}) => {
  const panel = async (title: string) => {
    const b = await page
      .locator(`section[aria-labelledby="${title}"]`)
      .boundingBox();
    if (!b) throw new Error(`${title}의 위치를 알 수 없다`);
    return b;
  };
  for (const width of [1280, 900]) {
    await page.setViewportSize({ width, height: 720 });
    const pupil = await panel("pupil-title");
    const graph = await panel("cutline-title");
    expect(pupil.x, `${width}px`).toBeLessThan(graph.x);
    expect(pupil.y, `${width}px`).toBe(graph.y);
    expect(pupil.width, `${width}px`).toBeCloseTo(graph.width, 0);
    // 마스크 패널 아래다.
    expect(pupil.y).toBeGreaterThan(await bottom(page, "plot-mask"));
  }
  await page.setViewportSize({ width: 800, height: 900 });
  const pupil = await panel("pupil-title");
  const graph = await panel("cutline-title");
  expect(pupil.y).toBeGreaterThanOrEqual(graph.y + graph.height);
  expect(await overflowX(page)).toBeLessThanOrEqual(0);
  // DOM에서는 그래프가 먼저다.
  expect(
    await page.evaluate(() =>
      document
        .getElementById("cutline-title")
        ?.compareDocumentPosition(
          document.getElementById("pupil-title") as Node,
        ),
    ),
  ).toBe(4);
  await page.setViewportSize({ width: 360, height: 800 });
  expect(await overflowX(page)).toBeLessThanOrEqual(0);
});

test("(24) 1280 x 720: 띠, 모든 컨트롤, 두 히트맵과 통계가 함께 보인다", async ({
  page,
}) => {
  const expectFold = async (label: string) => {
    for (const id of [
      "dose-hint",
      "stats-anchor",
      "plot-mask",
      "plot-aerial",
    ]) {
      expect(await bottom(page, id), `${label} ${id}`).toBeLessThanOrEqual(720);
    }
    expect(await page.evaluate(() => window.scrollY), label).toBe(0);
  };
  const rail = await box(page, "rail");
  expect([rail.y, rail.height]).toEqual([40, 48]);
  await expectFold("밀집 L/S");
  await page.getByTestId("illum-quadrupole").click();
  await expect(page.getByTestId("control-pole_angle-input")).toBeVisible();
  await expectFold("쿼드러폴");
});
