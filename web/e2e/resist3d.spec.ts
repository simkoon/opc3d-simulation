import { expect, type Page, test } from "@playwright/test";
import { ko } from "../src/i18n/ko";
import { hold, installHold, release } from "./hold";

// 인쇄 패턴 단계의 레지스트 입체와 단면(SCN-04, D-27, D-32, D-36). 픽셀이 아니라 장면 상자의 `data-*`와
// DOM의 글자를 본다. 압출의 모양(수직 측벽, 높이)은 Vitest(`scene/shapes.test.ts`)가 본다.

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

const RESIST = "./?at=pattern&show=resist";

const scene = (page: Page) => page.getByTestId("scene");
const inScene = (page: Page, id: string) => scene(page).getByTestId(id);
const notes = (page: Page) => page.getByTestId("scene-notes");
const count = async (page: Page, name: string) =>
  Number((await scene(page).getAttribute(name)) ?? "NaN");
const version = (page: Page) => count(page, "data-result-version");
const polygons = (page: Page, value: string) =>
  expect(scene(page)).toHaveAttribute("data-resist-polygons", value);

async function open(page: Page, address: string) {
  await page.goto(address);
  await expect(scene(page)).toHaveAttribute("data-camera", "idle");
  await expect(scene(page)).toHaveAttribute("data-result-version", /^[1-9]/);
}

async function commit(page: Page, field: string, value: string) {
  const input = page.getByTestId(`control-${field}-input`);
  await input.fill(value);
  await input.press("Enter");
}

/** 값을 바꾸고 장면이 그 값의 컨투어를 그릴 때까지 기다린다. */
async function redraw(page: Page, change: () => Promise<unknown>) {
  const before = await version(page);
  await change();
  await expect.poll(() => version(page)).toBeGreaterThan(before);
}

test("(1) 레지스트가 두께만큼 입체로 선다", async ({ page }) => {
  await open(page, RESIST);
  await expect
    .poll(() => count(page, "data-resist-polygons"))
    .toBeGreaterThan(0);
  // 두께 90 nm ÷ 장면 단위 100 nm. 과장하지 않는다.
  await expect(scene(page)).toHaveAttribute("data-resist-height", "0.9");
  await expect(scene(page)).toHaveAttribute("data-resist-holes", "0");
  // 윗면에 타깃이 놓인다.
  await expect.poll(() => count(page, "data-target-lines")).toBeGreaterThan(0);
});

test("(2) 포지티브와 수직 측벽의 주석은 레지스트 표시에만 있다", async ({
  page,
}) => {
  await open(page, RESIST);
  await expect(notes(page)).toContainText(ko["note.resist"]);
  await expect(notes(page)).toContainText(ko["note.wall"]);

  await inScene(page, "show-light").click();
  await expect(notes(page)).not.toContainText(ko["note.resist"]);
  await expect(notes(page)).not.toContainText(ko["note.wall"]);
  await expect(scene(page)).not.toHaveAttribute("data-resist-height", /.*/);

  // 장비의 웨이퍼도 레지스트 표시면 같은 주석이다.
  await open(page, "./?show=resist");
  await expect(notes(page)).toContainText(ko["note.resist"]);
  await expect(notes(page)).toContainText(ko["note.wall"]);
  // 웨이퍼 위는 평면도라 높이가 없다.
  await expect(scene(page)).not.toHaveAttribute("data-resist-height", /.*/);
});

test("(3) 두께 치수선이 예시 값이라고 말한다", async ({ page }) => {
  await open(page, RESIST);
  const label = inScene(page, "dim-thickness");
  await expect(label).toBeVisible();
  await expect(label).toHaveText(ko["dim.thickness"]({ t: "90" }));
});

test("(4) 콘택 홀은 기본 도즈에서 평평한 막이고 도즈를 올리면 구멍이 뚫린다", async ({
  page,
}) => {
  await open(page, `${RESIST}&p=contact_array`);
  // 전면에 남음: 코어의 영역은 창 전체 하나이고 구멍이 없다. 창 전체의 평평한 판이 선다.
  await polygons(page, "1");
  await expect(scene(page)).toHaveAttribute("data-resist-holes", "0");
  await expect(scene(page)).toHaveAttribute("data-contour-lines", "0");
  await expect(scene(page)).toHaveAttribute("data-resist-height", "0.9");
  await expect(inScene(page, "scene-message")).toContainText(
    "레지스트가 전면에 남습니다.",
  );

  await redraw(page, () => commit(page, "dose", "1.5"));
  await polygons(page, "1");
  await expect.poll(() => count(page, "data-resist-holes")).toBeGreaterThan(0);
  await expect(inScene(page, "scene-message")).toHaveCount(0);
});

test("(5) 전면 제거에서는 기판만 있고 문장이 말한다", async ({ page }) => {
  await open(page, RESIST);
  await redraw(page, () => commit(page, "diffusion", "50"));
  await redraw(page, () => commit(page, "dose", "1.5"));
  await polygons(page, "0");
  await expect(scene(page)).not.toHaveAttribute("data-resist-height", /.*/);
  await expect(inScene(page, "scene-message")).toContainText(
    "레지스트가 전면에서 없어집니다.",
  );
});

test("(6) 확산 길이를 바꾸면 결상을 다시 풀지 않고 새 입체를 그린다", async ({
  page,
}) => {
  await open(page, RESIST);
  await scene(page).evaluate((element) => {
    const seen: string[] = [];
    new MutationObserver(() => {
      seen.push(element.getAttribute("data-result-state") ?? "");
    }).observe(element, { attributeFilter: ["data-result-state"] });
    Object.assign(window, { seenStates: seen });
  });
  await redraw(page, () => commit(page, "diffusion", "6"));
  const seen = await page.evaluate(
    () => (window as unknown as { seenStates: string[] }).seenStates,
  );
  expect(seen).not.toContain("preview");
});

test("(7) 입체를 스무 번 새로 만들어도 형상이 쌓이지 않는다", async ({
  page,
}) => {
  await open(page, RESIST);
  await expect(inScene(page, "dim-thickness")).toBeVisible();
  const first = await count(page, "data-gl-geometries");
  expect(first).toBeGreaterThan(0);
  for (let i = 1; i <= 20; i++) {
    await redraw(page, () => commit(page, "diffusion", String(i)));
  }
  await expect(scene(page)).toHaveAttribute(
    "data-gl-geometries",
    String(first),
  );
});

// --- 단면 (SCN-04) ---

const SECTION = `${RESIST}&sec=1`;
const toggle = (page: Page) => inScene(page, "section-toggle");
const position = (page: Page) => inScene(page, "section-position-input");
const intervals = (page: Page) => count(page, "data-section-intervals");

/** 화면에 보이지 않는 단면의 문장. 토글이 `aria-describedby`로 가리킨다. */
async function sentence(page: Page) {
  const id = await toggle(page).getAttribute("aria-describedby");
  return (await page.locator(`[id="${id}"]`).textContent()) ?? "";
}

const said = (axis: string, v: number, n: number) =>
  ko["section.sr"]({ axis, v: String(v), n: String(n) });

test("(8) 단면 토글은 레지스트 표시에만 있고 켜면 정면에 가깝게 본다", async ({
  page,
}) => {
  await open(page, "./?at=pattern");
  await expect(toggle(page)).toHaveCount(0);
  await open(page, "./?show=resist");
  await expect(toggle(page)).toHaveCount(0);

  await open(page, RESIST);
  await expect(toggle(page)).toHaveAttribute("aria-pressed", "false");
  await expect(position(page)).toHaveCount(0);
  await toggle(page).click();
  await expect(toggle(page)).toHaveAttribute("aria-pressed", "true");
  await expect(scene(page)).toHaveAttribute("data-section", "1");
  await expect(page).toHaveURL(/[?&]sec=1/);
  // 내려다보는 각 12도
  await expect(scene(page)).toHaveAttribute("data-polar", "78.0");
  await expect(scene(page)).toHaveAttribute("data-camera", "idle");
  await expect(inScene(page, "section-horizontal")).toBeVisible();
  await expect(inScene(page, "section-vertical")).toBeVisible();
  await expect(position(page)).toBeVisible();
});

test("(9) 단면의 구간 수는 코어가 컷라인 위에서 준 구간의 수다", async ({
  page,
}) => {
  await open(page, SECTION);
  // 가로 컷은 밀집 선을 모두 가로지른다. 폴리곤마다 구간 하나다(배열의 길이면 두 배가 된다).
  const lines = await count(page, "data-resist-polygons");
  expect(lines).toBeGreaterThan(0);
  await expect(scene(page)).toHaveAttribute(
    "data-section-intervals",
    String(lines),
  );
  // 폭이나 위치의 목록은 말하지 않는다.
  await expect.poll(() => sentence(page)).toBe(said("y", 0, lines));
});

test("(10) 세로 컷을 반 주기 옮기면 선 위와 간격을 번갈아 지난다", async ({
  page,
}) => {
  await open(page, SECTION);
  await inScene(page, "section-vertical").click();
  const seen: number[] = [];
  for (const x of [0, 60]) {
    if (x !== 0) {
      await position(page).fill(String(x));
      await position(page).press("Enter");
    }
    await expect.poll(() => sentence(page)).toContain(`x = ${x} nm`);
    await expect(page).toHaveURL(new RegExp(`cut=v:${x}(&|$)`));
    const n = Number(/(\d+)곳/.exec(await sentence(page))?.[1]);
    await expect(scene(page)).toHaveAttribute(
      "data-section-intervals",
      String(n),
    );
    seen.push(n);
  }
  expect(seen[0] + seen[1]).toBe(1);
});

test("(11) 위치 입력의 방향키가 컷라인을 옮기고 단면이 따라온다", async ({
  page,
}) => {
  await open(page, SECTION);
  const before = await intervals(page);
  await position(page).focus();
  await page.keyboard.press("ArrowUp");
  await expect(position(page)).toHaveValue("1");
  await expect(page).toHaveURL(/[?&]cut=h:1(&|$)/);
  await expect.poll(() => sentence(page)).toBe(said("y", 1, before));
  await expect(scene(page)).toHaveAttribute("data-section", "1");
});

test("(12) 3D에서 바꾼 컷라인이 2D의 컷라인이다", async ({ page }) => {
  await open(page, SECTION);
  await inScene(page, "section-vertical").click();
  await position(page).fill("60");
  await position(page).press("Enter");
  await page.getByTestId("screen-2d").click();
  await expect(page.getByTestId("cutline-position-input")).toHaveValue("60");
  await expect(page.getByTestId("cutline-vertical")).toHaveAttribute(
    "data-state",
    "on",
  );
});

test("(13) 링크가 단계, 표시, 단면, 확산 길이를 되살린다", async ({ page }) => {
  await open(page, `${SECTION}&diff=20`);
  await expect(scene(page)).toHaveAttribute("data-at", "pattern");
  await expect(scene(page)).toHaveAttribute("data-show", "resist");
  await expect(scene(page)).toHaveAttribute("data-section", "1");
  await expect(scene(page)).toHaveAttribute("data-polar", "78.0");
  await expect(page.getByTestId("control-diffusion-input")).toHaveValue("20");
});

test("(14) 단면을 끄면 속성이 없어지고 기본 자세로 돌아간다", async ({
  page,
}) => {
  await open(page, RESIST);
  await expect(scene(page)).toHaveAttribute("data-polar", "45.0");
  await toggle(page).click();
  await expect(scene(page)).toHaveAttribute("data-polar", "78.0");
  await expect.poll(() => intervals(page)).toBeGreaterThan(0);
  await toggle(page).click();
  await expect(scene(page)).toHaveAttribute("data-section", "0");
  await expect(scene(page)).not.toHaveAttribute("data-section-intervals", /.*/);
  await expect(scene(page)).toHaveAttribute("data-polar", "45.0");
});

test("(15) 전면에 남은 레지스트의 단면은 구간 하나다", async ({ page }) => {
  await open(page, `${SECTION}&p=contact_array`);
  await expect(inScene(page, "scene-message")).toContainText(
    "레지스트가 전면에 남습니다.",
  );
  await expect(scene(page)).toHaveAttribute("data-section-intervals", "1");
  await expect.poll(() => sentence(page)).toContain("남는 구간 1곳");
});

test("(16) 컷라인을 옮기고 단면을 여닫아도 형상이 쌓이지 않는다", async ({
  page,
}) => {
  await open(page, SECTION);
  await expect(inScene(page, "dim-thickness")).toBeVisible();
  await expect(scene(page)).toHaveAttribute("data-section-intervals", /\d/);
  const first = await count(page, "data-gl-geometries");
  await position(page).focus();
  for (let i = 1; i <= 10; i++) {
    await page.keyboard.press("ArrowUp");
    await expect.poll(() => sentence(page)).toContain(`y = ${i} nm`);
  }
  for (let i = 0; i < 5; i++) {
    await toggle(page).click();
    await expect(scene(page)).toHaveAttribute("data-section", "0");
    await toggle(page).click();
    await expect(scene(page)).toHaveAttribute("data-section-intervals", /\d/);
  }
  await expect(scene(page)).toHaveAttribute(
    "data-gl-geometries",
    String(first),
  );
});

/** 두 상자가 겹치지 않는다. */
async function apart(page: Page, a: string, b: string) {
  const p = await page.getByTestId(a).boundingBox();
  const q = await page.getByTestId(b).boundingBox();
  if (!p || !q) throw new Error("상자가 없다");
  expect(
    p.x + p.width <= q.x ||
      q.x + q.width <= p.x ||
      p.y + p.height <= q.y ||
      q.y + q.height <= p.y,
    `${a}와 ${b}`,
  ).toBe(true);
}

/** 방향과 위치가 서는 곳. 좁거나 낮은 화면에서는 장면 상자 아래다. */
for (const [width, height, below] of [
  [1280, 720, false],
  [800, 500, true],
  [390, 844, true],
] as const) {
  test(`(17) 단면의 조작은 ${width}x${height}에서 입체의 조작을 덮지 않는다`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await open(page, SECTION);
    const frame = await scene(page).boundingBox();
    if (!frame) throw new Error("상자가 없다");
    for (const id of [
      "section-toggle",
      "section-horizontal",
      "section-position-input",
    ]) {
      await expect(page.getByTestId(id)).toBeVisible();
      await apart(page, id, "view-buttons");
      await apart(page, id, "show-resist");
    }
    for (const id of ["section-horizontal", "section-position-input"]) {
      const box = await page.getByTestId(id).boundingBox();
      if (!box) throw new Error("상자가 없다");
      expect(box.y >= frame.y + frame.height, id).toBe(below);
    }
    if (width >= 900) {
      expect(
        await page.evaluate(
          () =>
            document.documentElement.scrollHeight -
            document.documentElement.clientHeight,
        ),
      ).toBe(0);
    }
  });
}

// --- 미리보기 ---

/** NA 슬라이더를 잡고 왼쪽으로 끈 채 둔다. */
async function dragNa(page: Page) {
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
  await page.mouse.move(x - track.width * 0.05, y, { steps: 3 });
}

test("(18) 구멍이 많은 입체는 미리보기 동안 앞의 것을 두고 놓으면 새로 만든다", async ({
  page,
}) => {
  // 피치 100의 콘택은 구멍이 121개이고 점이 8000개쯤이라 무겁다(`scene/steady.ts`의 6000).
  await open(page, `${RESIST}&p=contact_array&pitch=100&cd=60&dose=1.5`);
  await expect.poll(() => count(page, "data-resist-holes")).toBeGreaterThan(0);
  const before = await version(page);
  await dragNa(page);
  await expect(scene(page)).toHaveAttribute("data-result-state", "preview");
  expect(await version(page)).toBe(before);
  await page.mouse.up();
  await expect(scene(page)).toHaveAttribute("data-result-state", "final");
  await expect.poll(() => version(page)).toBeGreaterThan(before);
});

test("(19) 가벼운 입체는 미리보기도 따라온다", async ({ page }) => {
  await open(page, `${RESIST}&p=l_shape`);
  const before = await version(page);
  await dragNa(page);
  await expect(scene(page)).toHaveAttribute("data-result-state", "preview");
  await expect.poll(() => version(page)).toBeGreaterThan(before);
  await page.mouse.up();
  await expect(scene(page)).toHaveAttribute("data-result-state", "final");
});

test("(20) 남은 레지스트가 없는 단면에서도 바닥 치수 라벨은 치수선에 선다", async ({
  page,
}) => {
  // 고립 라인은 창이 선폭과 상관없이 같고 컷라인과 자세도 같다. 바닥 치수선은 두 조건에서 같은 곳(잘린
  // 면의 기판 아래)에 있으므로 라벨도 같은 곳에 서야 한다.
  const label = inScene(page, "dim-pattern-bar");
  await open(page, `${SECTION}&p=iso_line&cd=60`);
  await expect
    .poll(() => count(page, "data-resist-polygons"))
    .toBeGreaterThan(0);
  await expect(label).toBeVisible();
  const solid = await label.boundingBox();

  await open(page, `${SECTION}&p=iso_line&cd=30`);
  await polygons(page, "0");
  await expect(scene(page)).toHaveAttribute("data-section-intervals", "0");
  await expect(label).toBeVisible();
  const empty = await label.boundingBox();
  if (!solid || !empty) throw new Error("라벨의 상자가 없다");
  expect(Math.abs(empty.x - solid.x)).toBeLessThan(1);
  expect(Math.abs(empty.y - solid.y)).toBeLessThan(1);
});

test("(21) 앞의 입체를 두는 동안에는 라벨과 카메라도 그려 둔 창의 것이다", async ({
  page,
}) => {
  // 선폭 200의 콘택 배열은 피치를 300에서 늘려도 미리보기의 점이 6000개를 넘어 앞의 입체가 남고, 새 결과의 창은 더
  // 넓다. 거리, 라벨의 자리, 라벨의 값이 그 새 창을 따르면 그려진 입체와 어긋난다.
  await open(page, `${SECTION}&p=contact_array&pitch=300&cd=200&dose=1.5`);
  await expect.poll(() => count(page, "data-resist-holes")).toBeGreaterThan(0);
  const label = inScene(page, "dim-pattern-bar");
  await expect(label).toBeVisible();
  const read = async () => ({
    distance: await scene(page).getAttribute("data-distance"),
    window: await scene(page).getAttribute("data-resist-window"),
    text: await label.textContent(),
    box: await label.boundingBox(),
  });
  const before = await read();
  const drawn = await version(page);

  const slider = page.getByTestId("control-pitch-slider");
  const thumb = slider.getByRole("slider");
  await thumb.scrollIntoViewIfNeeded();
  const track = await slider.boundingBox();
  const knob = await thumb.boundingBox();
  if (!track || !knob) throw new Error("피치 슬라이더의 위치를 읽지 못했다");
  const y = knob.y + knob.height / 2;
  await page.mouse.move(knob.x + knob.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(knob.x + knob.width / 2 + track.width * 0.15, y, {
    steps: 3,
  });
  await expect(scene(page)).toHaveAttribute("data-result-state", "preview");
  // 새 창이 거리를 옮긴다면 그다음 프레임들에 적힌다.
  await page.waitForTimeout(500);
  expect(await version(page)).toBe(drawn);
  expect(await read()).toEqual(before);

  await page.mouse.up();
  await expect(scene(page)).toHaveAttribute("data-result-state", "final");
  await expect.poll(() => version(page)).toBeGreaterThan(drawn);
  await expect
    .poll(async () => (await read()).distance)
    .not.toBe(before.distance);
});

/** 캔버스의 그림만. 위에 겹친 DOM(라벨, 칩, 컨트롤)은 감추고 둥근 모서리는 잘라 낸다. */
async function pixels(page: Page) {
  const box = await scene(page).locator("canvas").boundingBox();
  if (!box) throw new Error("캔버스가 없다");
  const inset = 12;
  return page.screenshot({
    clip: {
      x: box.x + inset,
      y: box.y + inset,
      width: box.width - 2 * inset,
      height: box.height - 2 * inset,
    },
    style:
      '[data-testid="scene"] * { visibility: hidden !important } [data-testid="scene"] canvas { visibility: visible !important }',
  });
}

test("(22) 패턴을 바꾸고 새 결과가 오기 전에는 그려 둔 결과의 컷라인에서 자른다", async ({
  page,
}) => {
  await installHold(page);
  await open(page, SECTION);
  await expect.poll(() => intervals(page)).toBeGreaterThan(0);
  const label = inScene(page, "dim-pattern-bar");
  await expect(label).toBeVisible();

  // 계산을 붙잡는다. 그림이 달라지는 것은 둘레의 점선("계산 중")뿐이다.
  await hold(page);
  await commit(page, "na", "1.2");
  await expect(scene(page)).toHaveAttribute("data-result-state", "computing");
  await expect(scene(page)).toHaveAttribute("data-camera", "idle");
  const read = async () => ({
    azimuth: await scene(page).getAttribute("data-azimuth"),
    intervals: await intervals(page),
    box: await label.boundingBox(),
  });
  const before = await read();
  const drawn = await pixels(page);
  expect(before.azimuth).toBe("0.0");

  // 라인 끝의 처음 컷라인은 세로다. 그려 둔 것은 아직 밀집 선이라 평면, 카메라, 라벨이 그대로여야 한다.
  await page.getByTestId("preset-radio-line_end").click();
  await page.waitForTimeout(1500);
  expect(await read()).toEqual(before);
  expect((await pixels(page)).equals(drawn)).toBe(true);
  // 컨트롤도 그려 둔 단면의 선을 말하고, 그 선은 새 패턴의 것이 아니라서 고치지 못한다.
  await expect(position(page)).toHaveValue("0");
  await expect(position(page)).toHaveAttribute("aria-disabled", "true");
  for (const name of ["section-horizontal", "section-vertical"]) {
    await expect(inScene(page, name)).toHaveAttribute("aria-disabled", "true");
  }
  await expect(inScene(page, "section-horizontal")).toHaveAttribute(
    "data-state",
    "on",
  );

  await release(page);
  await expect(scene(page)).toHaveAttribute("data-azimuth", "-75.0");
  await expect.poll(() => label.boundingBox()).not.toEqual(before.box);
  await expect(position(page)).not.toHaveAttribute("aria-disabled", "true");
  await expect(inScene(page, "section-vertical")).toHaveAttribute(
    "data-state",
    "on",
  );
});

test("(23) 계산되지 않는 값이면 단면의 문장이 지난 결과의 구간 수를 읽지 않는다", async ({
  page,
}) => {
  await open(page, SECTION);
  const lines = await count(page, "data-resist-polygons");
  await expect.poll(() => sentence(page)).toBe(said("y", 0, lines));

  await commit(page, "cd", "9999");
  await expect(scene(page)).toHaveAttribute(
    "data-result-state",
    "not-computed",
  );
  await expect(scene(page)).not.toHaveAttribute("data-section-intervals", /.*/);
  // 단면이 없으므로 토글과 위치 입력의 설명에도 구간의 수가 없다.
  await expect.poll(() => sentence(page)).toBe("");

  await commit(page, "cd", "60");
  await expect.poll(() => sentence(page)).toBe(said("y", 0, lines));
});

test("(24) 2D의 계산 타일 전체에서 창 밖에 둔 컷라인도 3D의 입력과 문장은 자르는 자리를 말한다", async ({
  page,
}) => {
  await open(page, SECTION);
  await page.getByTestId("screen-2d").click();
  await page.getByTestId("view-full").click();
  const stored = page.getByTestId("cutline-position-input");
  await stored.fill("800");
  await stored.press("Enter");
  await expect(stored).toHaveValue("800");

  // 3D의 창은 관심 영역(±600)이라 그 끝에서 자른다.
  await page.getByTestId("screen-3d").click();
  await expect(scene(page)).toHaveAttribute("data-camera", "idle");
  await expect(position(page)).toHaveValue("600");
  await expect.poll(() => sentence(page)).toContain("y = 600 nm");
  const n = Number(/(\d+)곳/.exec(await sentence(page))?.[1]);
  await expect(scene(page)).toHaveAttribute(
    "data-section-intervals",
    String(n),
  );
  // 고치지 않고 칸을 지나가면 2D의 자리는 그대로다.
  await position(page).focus();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Tab");
  await page.getByTestId("screen-2d").click();
  await expect(stored).toHaveValue("800");

  // 3D에서 안쪽으로 옮기면 그때부터는 그 자리다.
  await page.getByTestId("screen-3d").click();
  await position(page).focus();
  await page.keyboard.press("ArrowDown");
  await expect(position(page)).toHaveValue("599");
  await expect.poll(() => sentence(page)).toContain("y = 599 nm");
  await page.getByTestId("screen-2d").click();
  await expect(stored).toHaveValue("599");
});
