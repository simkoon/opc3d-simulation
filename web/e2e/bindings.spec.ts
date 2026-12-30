import { expect, type Page, test } from "@playwright/test";
import { ko } from "../src/i18n/ko";
import { hold, installHold, release } from "./hold";
import { analysis } from "./open";
import { pretendHardwareGpu } from "./renderer";

// 장면의 결과 무늬가 계산 결과에 묶여 있는가(SCN-02). 픽셀이 아니라 장면 상자의 `data-*`를 보고,
// 컨투어의 수는 2D 화면이 같은 점으로 그린 path와 견준다. `data-result-version`은 장면이 그린 뒤에
// 오른다.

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
const attr = async (page: Page, name: string) =>
  (await scene(page).getAttribute(name)) ?? "";
const version = async (page: Page) =>
  Number(await attr(page, "data-result-version"));

async function open(page: Page, address = "./") {
  await page.goto(address);
  await expect(scene(page)).toHaveAttribute("data-camera", "idle");
  await expect(scene(page)).toHaveAttribute("data-result-version", /^[1-9]/);
}

/** 장면이 `after`보다 새 결과를 그릴 때까지 기다린다. */
const drawnAfter = (page: Page, after: number) =>
  expect.poll(() => version(page)).toBeGreaterThan(after);

/** 값을 바꾸고 장면이 그 결과를 그릴 때까지 기다린다. */
async function redraw(page: Page, change: () => Promise<unknown>) {
  const before = await version(page);
  await change();
  await drawnAfter(page, before);
}

async function commit(page: Page, field: string, value: string) {
  const input = page.getByTestId(`control-${field}-input`);
  await input.fill(value);
  await input.press("Enter");
}

/** 2D의 aerial 패널이 그린 컨투어의 `d`. 2D 화면에 갔다가 3D로 돌아온다. */
async function contourPath2d(page: Page): Promise<string> {
  await page.getByTestId("screen-2d").click();
  const path = page.getByTestId("contour-aerial");
  await expect(path).toHaveAttribute("d", /^M/);
  const d = (await path.getAttribute("d")) ?? "";
  await page.getByTestId("screen-3d").click();
  await expect(scene(page)).toHaveAttribute("data-result-version", /^[1-9]/);
  return d;
}

/** 꺾은선의 수 */
const lines = (d: string) => d.split("M").length - 1;

test("(1) 첫 결과의 컨투어와 창이 2D의 관심 영역과 같다", async ({ page }) => {
  await open(page);
  expect(await version(page)).toBeGreaterThanOrEqual(1);
  const count = Number(await attr(page, "data-contour-lines"));
  expect(count).toBeGreaterThan(0);
  await expect(scene(page)).toHaveAttribute(
    "data-resist-window",
    "-600,600,-600,600",
  );
  expect(lines(await contourPath2d(page))).toBe(count);
});

test("(2) 프리셋, NA, 조명을 바꾸면 새 결과를 그린다", async ({ page }) => {
  await open(page);
  const dense = await attr(page, "data-contour-lines");
  await redraw(page, () => page.getByTestId("preset-radio-l_shape").click());
  const count = await attr(page, "data-contour-lines");
  expect(count).not.toBe(dense);
  expect(lines(await contourPath2d(page))).toBe(Number(count));
  await redraw(page, () => commit(page, "na", "1.2"));
  await redraw(page, () => page.getByTestId("illum-conventional").click());
});

test("(3) 결과 번호는 그린 뒤에 오른다. 답을 붙잡은 동안에는 그대로다", async ({
  page,
}) => {
  await installHold(page);
  await open(page);
  const before = await version(page);
  await hold(page);
  await commit(page, "na", "1.08");
  // 조리개가 새 값을 따랐으므로 값을 바꾼 뒤의 프레임이 그려졌다.
  await expect(scene(page)).toHaveAttribute("data-aperture", "0.800");
  expect(await version(page)).toBe(before);
  await release(page);
  await drawnAfter(page, before);
});

test("(4) 3D의 창은 관심 영역이고 2D의 타일 전체 선택은 남는다", async ({
  page,
}) => {
  // 2D의 관심 영역에서 그린 컨투어
  await page.goto(analysis("./?p=iso_line"));
  const contour = page.getByTestId("contour-aerial");
  await expect(contour).toHaveAttribute("d", /^M/);
  const roi = await contour.getAttribute("d");

  await open(page, "./?p=iso_line&view=full");
  const window3d = "-600,600,-600,600";
  await expect(scene(page)).toHaveAttribute("data-resist-window", window3d);

  await page.getByTestId("screen-2d").click();
  // 타일 전체의 창으로 다시 읽은 선은 플롯의 위아래를 거의 다 지난다(좌표 한 변은 1000).
  await expect
    .poll(async () => {
      const d = (await contour.getAttribute("d")) ?? "";
      const ys = [...d.matchAll(/[ML] \S+ (\S+)/g)].map((m) => Number(m[1]));
      return Math.max(...ys) - Math.min(...ys);
    })
    .toBeGreaterThan(900);
  expect(await contour.getAttribute("d")).not.toBe(roi);

  await page.getByTestId("screen-3d").click();
  await expect(scene(page)).toHaveAttribute("data-resist-window", window3d);
});

test("(5) 콘택 홀은 기본 도즈에서 컨투어가 없고 도즈를 올리면 생긴다", async ({
  page,
}) => {
  await open(page);
  await redraw(page, () =>
    page.getByTestId("preset-radio-contact_array").click(),
  );
  await expect(scene(page)).toHaveAttribute("data-contour-lines", "0");
  await redraw(page, () => commit(page, "dose", "1.5"));
  expect(Number(await attr(page, "data-contour-lines"))).toBeGreaterThan(0);
});

for (const tier of ["low", "high"] as const) {
  test(`(6) 값을 스무 번 바꿔도 텍스처와 형상의 수가 늘지 않는다(${tier})`, async ({
    page,
  }) => {
    // 환경 맵과 접촉 그림자는 `high`에만 있다. 카메라는 옮기지 않아 화질이 낮아지지 않는다.
    if (tier === "high") await pretendHardwareGpu(page);
    await open(page);
    await expect(scene(page)).toHaveAttribute("data-tier", tier);
    const memory = async () => [
      await attr(page, "data-gl-textures"),
      await attr(page, "data-gl-geometries"),
    ];
    const first = await memory();
    expect(Number(first[0])).toBeGreaterThan(0);
    expect(Number(first[1])).toBeGreaterThan(0);
    for (let i = 0; i < 20; i++) {
      await redraw(page, () => commit(page, "na", i % 2 ? "1.3" : "1.2"));
    }
    expect(await memory()).toEqual(first);
  });
}

const light = (page: Page) => page.getByTestId("show-light");
const resist = (page: Page) => page.getByTestId("show-resist");
const checked = async (page: Page, id: "light" | "resist") => {
  await expect(page.getByTestId(`show-${id}`)).toHaveAttribute(
    "aria-checked",
    "true",
  );
};

test("(7) 장비의 캔버스 왼쪽 아래에 웨이퍼 표시 토글이 있고 처음은 빛의 세기다", async ({
  page,
}) => {
  await open(page);
  // 하나만 고르는 토글 묶음은 radiogroup이다.
  const group = page.getByRole("radiogroup", { name: ko["show.group"] });
  await expect(group.getByTestId("show-light")).toHaveText(ko["show.light"]);
  await expect(group.getByTestId("show-resist")).toHaveText(ko["show.resist"]);
  await checked(page, "light");
  const box = await scene(page).boundingBox();
  const toggle = await group.boundingBox();
  if (!box || !toggle) throw new Error("상자가 없다");
  expect(toggle.x - box.x).toBeLessThanOrEqual(10);
  expect(box.y + box.height - (toggle.y + toggle.height)).toBeLessThanOrEqual(
    10,
  );
});

test("(8) 레지스트를 고르면 주소에 남고 코어의 폴리곤을 그린다", async ({
  page,
}) => {
  await open(page);
  await resist(page).click();
  await expect(scene(page)).toHaveAttribute("data-show", "resist");
  await expect(page).toHaveURL(/[?&]show=resist/);
  await expect(scene(page)).toHaveAttribute(
    "data-resist-polygons",
    /^[1-9]\d*$/,
  );
  // 고른 칸을 다시 눌러도 풀리지 않고 포커스가 남는다.
  await resist(page).click();
  await checked(page, "resist");
  await expect(resist(page)).toBeFocused();
  await light(page).click();
  await expect(light(page)).toBeFocused();
  await expect(scene(page)).toHaveAttribute("data-show", "light");
  await expect(page).not.toHaveURL(/show=/);
  await expect(scene(page)).toHaveAttribute("data-resist-polygons", "0");
});

test("(9) show=resist 주소로 열면 레지스트이고 2D에 다녀와도 남는다", async ({
  page,
}) => {
  await open(page, "./?v=1&show=resist");
  await checked(page, "resist");
  await page.getByTestId("screen-2d").click();
  await expect(page.getByTestId("plot-aerial")).toBeVisible();
  await page.getByTestId("screen-3d").click();
  await checked(page, "resist");
});

test("(10) 표시 토글은 장비와 인쇄 패턴 단계에만 있다", async ({ page }) => {
  await open(page);
  for (const [level, count] of [
    ["pattern", 1],
    ["mask", 0],
    ["wafer", 0],
    ["field", 0],
    ["machine", 1],
  ] as const) {
    await page.getByTestId(`ladder-${level}`).click();
    await expect(scene(page)).toHaveAttribute("data-level", level);
    await expect(light(page)).toHaveCount(count);
    await expect(resist(page)).toHaveCount(count);
  }
});

test("(11) 뒤집힘을 그리지 않았다는 주석은 장비와 마스크 무늬 단계에 있다", async ({
  page,
}) => {
  const notes = page.getByTestId("scene-notes");
  // 기본 조건의 장비 단계에서는 안내가 방향 주석의 자리를 대신한다(D-42 L11).
  await open(page);
  await expect(notes).toContainText(ko["note.isofocal"]);
  await expect(notes).not.toContainText(ko["note.orientation"]);
  // 조건이 깨진 주소의 장비 단계에는 방향 주석이 있다.
  await open(page, "./?dose=1.05");
  await expect(notes).toContainText(ko["note.orientation"]);
  await page.getByTestId("ladder-mask").click();
  await expect(scene(page)).toHaveAttribute("data-level", "mask");
  await expect(notes).toContainText(ko["note.orientation"]);
  await page.getByTestId("ladder-wafer").click();
  await expect(scene(page)).toHaveAttribute("data-level", "wafer");
  await expect(notes).not.toContainText(ko["note.orientation"]);
});

const orders = async (page: Page) => Number(await attr(page, "data-orders"));

test("(12) 기본 조건의 장비에 회절 차수와 환형 광원 하나를 그린다", async ({
  page,
}) => {
  await open(page);
  expect(await orders(page)).toBeGreaterThan(0);
  expect(await orders(page)).toBeLessThanOrEqual(25);
  await expect(scene(page)).toHaveAttribute("data-source-arcs", "1");
  await expect(scene(page)).toHaveAttribute("data-spectrum", "0");
});

test("(13) 조명을 바꾸면 광원 원판의 조각이 따라온다", async ({ page }) => {
  await open(page);
  for (const [group, arcs] of [
    ["dipole", "2"],
    ["quadrupole", "4"],
    ["annular", "1"],
  ]) {
    await redraw(page, () => page.getByTestId(`illum-${group}`).click());
    await expect(scene(page)).toHaveAttribute("data-source-arcs", arcs);
  }
});

test("(14) 반복되지 않는 패턴은 차수 선 없이 스펙트럼을 그린다", async ({
  page,
}) => {
  await open(page);
  await redraw(page, () => page.getByTestId("preset-radio-iso_line").click());
  await expect(scene(page)).toHaveAttribute("data-orders", "0");
  await expect(scene(page)).toHaveAttribute("data-spectrum", "1");
  await redraw(page, () => page.getByTestId("preset-radio-dense_ls").click());
  await expect(scene(page)).toHaveAttribute("data-spectrum", "0");
  expect(await orders(page)).toBeGreaterThan(0);
});

test("(15) 렌즈 정거장의 주석이 차수와 이어진 스펙트럼을 가른다", async ({
  page,
}) => {
  await open(page);
  const notes = page.getByTestId("scene-notes");
  await expect(notes).not.toContainText(ko["note.orders"]);
  await page.getByTestId("rail-pupil").click();
  await expect(scene(page)).toHaveAttribute("data-at", "lens");
  await expect(notes).toContainText(ko["note.orders"]);
  await expect(notes).not.toContainText(ko["note.continuous"]);

  await redraw(page, () => page.getByTestId("preset-radio-iso_line").click());
  await expect(notes).toContainText(ko["note.continuous"]);
  await expect(notes).not.toContainText(ko["note.orders"]);

  await page.getByTestId("ladder-wafer").click();
  await expect(scene(page)).toHaveAttribute("data-level", "wafer");
  await expect(notes).not.toContainText(ko["note.continuous"]);
  await expect(notes).not.toContainText(ko["note.orders"]);
});

/** 함께 바뀌어야 하는 속성. 앞이 결과 번호다. */
const TOGETHER = [
  "data-result-version",
  "data-orders",
  "data-contour-lines",
  "data-source-arcs",
];

test("(16) 광원, 차수, 컨투어는 결과 번호와 함께 바뀐다", async ({ page }) => {
  await open(page);
  // 콘택 홀의 새 값이 밀집 선과 모두 달라야 섞인 기록을 가를 수 있다.
  await redraw(page, () => page.getByTestId("illum-dipole").click());
  const read = () => Promise.all(TOGETHER.map((name) => attr(page, name)));
  const before = await read();
  await scene(page).evaluate((element, names) => {
    const seen: string[][] = [];
    (window as unknown as { __seen: string[][] }).__seen = seen;
    new MutationObserver(() => {
      seen.push(names.map((name) => element.getAttribute(name) ?? ""));
    }).observe(element, { attributes: true, attributeFilter: names });
  }, TOGETHER);
  await redraw(page, () =>
    page.getByTestId("preset-radio-contact_array").click(),
  );
  const after = await read();
  for (const i of [1, 2]) expect(after[i]).not.toBe(before[i]);
  expect(Number(after[1])).toBeLessThanOrEqual(25);
  const seen = await page.evaluate(
    () => (window as unknown as { __seen: string[][] }).__seen,
  );
  expect(seen.length).toBeGreaterThan(0);
  for (const record of seen) {
    expect([before, after]).toContainEqual(record);
  }
});

const inScene = (page: Page, id: string) => scene(page).getByTestId(id);
const state = (page: Page, value: string) =>
  expect(scene(page)).toHaveAttribute("data-result-state", value);

test("(17) 엔진을 불러오는 동안에는 장비 형상과 그 사실만 있다", async ({
  page,
}) => {
  let arrive = () => {};
  const held = new Promise<void>((resolve) => {
    arrive = resolve;
  });
  await page.route("**/*.wasm", async (route) => {
    await held;
    await route.continue();
  });
  await page.goto("./");
  await expect(scene(page)).toHaveAttribute("data-camera", "idle");
  await state(page, "none");
  await expect(scene(page)).toContainText(ko["status.loading_engine"]);
  await expect(scene(page)).toHaveAttribute("data-parts", "6");
  await expect(scene(page)).not.toHaveAttribute("data-orders", /[1-9]/);
  await expect(scene(page)).not.toHaveAttribute("data-contour-lines", /[1-9]/);
  await expect(inScene(page, "result-status")).toHaveCount(0);

  arrive();
  await state(page, "final");
  await expect(scene(page)).not.toContainText(ko["status.loading_engine"]);
});

test("(18) 첫 결과 뒤에는 최종이고 오른쪽 위의 칩이 말한다", async ({
  page,
}) => {
  await open(page);
  await state(page, "final");
  const chip = inScene(page, "result-status");
  await expect(chip).toHaveText(ko["status.final"]);
  const box = await scene(page).boundingBox();
  const at = await chip.boundingBox();
  if (!box || !at) throw new Error("상자가 없다");
  expect(box.x + box.width - (at.x + at.width)).toBeLessThanOrEqual(18);
  expect(at.y - box.y).toBeLessThanOrEqual(18);
});

/** NA 썸을 눌러 왼쪽으로 옮긴다. 누른 채로 돌아온다. */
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
  await page.mouse.move(x - track.width * 0.2, y, { steps: 10 });
}

test("(19) 끄는 동안은 미리보기이고 놓은 값의 답이 오면 최종이다", async ({
  page,
}) => {
  await installHold(page);
  // 광원점을 줄일 수 있는 패턴이라야 미리보기가 있다.
  await open(page, "./?p=l_shape");
  await dragNa(page);
  await state(page, "preview");
  await expect(inScene(page, "result-status")).toHaveText(ko["status.preview"]);
  await hold(page);
  await page.mouse.up();
  await release(page);
  await state(page, "final");
});

test("(20) 답이 늦으면 이전 결과라고 말하고 번호는 그대로다", async ({
  page,
}) => {
  await installHold(page);
  await open(page);
  const before = await version(page);
  await hold(page);
  await commit(page, "na", "1.08");
  await state(page, "computing");
  await expect(inScene(page, "scene-stale")).toHaveText(ko["scene.stale"]);
  expect(await version(page)).toBe(before);
  await release(page);
  await state(page, "final");
  await expect(inScene(page, "scene-stale")).toHaveCount(0);
  expect(await version(page)).toBeGreaterThan(before);
});

test("(21) 계산되지 않는 값이면 배지를 달고 조리개는 남는다", async ({
  page,
}) => {
  await open(page, "./?v=1&show=resist");
  const before = await version(page);
  await commit(page, "na", "2");
  await state(page, "not-computed");
  await expect(inScene(page, "badge-not-computed")).toBeVisible();
  await expect(scene(page)).toHaveAttribute("data-aperture", "1.000");
  await expect(scene(page)).toHaveAttribute("data-resist-polygons", "0");
  await expect(scene(page)).toHaveAttribute("data-contour-lines", "0");
  expect(await version(page)).toBe(before);
  await commit(page, "na", "1.35");
  await state(page, "final");
  await expect(inScene(page, "badge-not-computed")).toHaveCount(0);
});

test("(22) 콘택 홀의 전면 남음 문장은 열리는 도즈를 말한다", async ({
  page,
}) => {
  await open(page, "./?p=contact_array");
  const message = inScene(page, "scene-message");
  await expect(message).toContainText(
    ko["contour.all_resist"]({ d: "" }).split("도즈를")[0],
  );
  const dose = /도즈를 ([\d.]+) 이상/.exec(await message.innerText())?.[1];
  if (!dose) throw new Error("도즈가 없다");
  // 웨이퍼의 결과가 보이지 않는 단계에는 없다.
  await page.getByTestId("ladder-wafer").click();
  await expect(scene(page)).toHaveAttribute("data-level", "wafer");
  await expect(message).toHaveCount(0);
  await page.getByTestId("ladder-machine").click();
  await expect(scene(page)).toHaveAttribute("data-level", "machine");
  await redraw(page, () => commit(page, "dose", dose));
  await expect(message).toHaveCount(0);
});
