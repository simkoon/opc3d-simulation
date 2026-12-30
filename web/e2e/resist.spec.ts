import { expect, type Page, test } from "@playwright/test";
import { ko } from "../src/i18n/ko";
import { openAnalysis } from "./open";

// 2D 화면의 타깃 점선과 인쇄 컨투어의 e2e(RES-01, 성공 기준 3). 컨투어의 위치가 맞는지는 코어의
// 해석해 시험이 본다. 여기서는 화면까지 이어져 있고 값을 따라 움직이는지를 본다. 값을 바꾼 뒤에는
// 화면의 글자나 속성이 바뀔 때까지 기다린다(고정 sleep 없음).

const KEY = "점선 타깃 레이아웃 · 주황 실선 인쇄 컨투어";
const ALL_RESIST =
  /^레지스트가 전면에 남습니다\. 도즈를 (\d+\.\d+) 이상으로 올리면 열립니다\.$/;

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

async function open(page: Page, search = "") {
  await openAnalysis(page, `./${search}`);
  await expect(page.getByTestId("stat-center")).toHaveText(/\d\.\d{4}/);
}

async function commit(page: Page, field: string, value: string) {
  const input = page.getByTestId(`control-${field}-input`);
  await input.fill(value);
  await input.press("Enter");
}

/** 그 path의 `d`. 요소가 없으면 시험이 실패한다. */
const dOf = async (page: Page, testId: string) =>
  (await page.getByTestId(testId).getAttribute("d")) ?? "";

const changesFrom = (page: Page, testId: string, before: string) =>
  expect.poll(() => dOf(page, testId)).not.toBe(before);

const pixels = (page: Page) =>
  page
    .getByTestId("plot-aerial")
    .locator("canvas")
    .evaluate((c) => (c as HTMLCanvasElement).toDataURL());

async function box(page: Page, testId: string) {
  const b = await page.getByTestId(testId).boundingBox();
  if (!b) throw new Error(`${testId}의 위치를 알 수 없다`);
  return b;
}

test("(1) 두 플롯에 타깃 점선과 인쇄 컨투어가 있고 범례 줄이 두 선을 말한다", async ({
  page,
}) => {
  await open(page);
  for (const panel of ["mask", "aerial"]) {
    await expect(page.getByTestId(`target-${panel}`)).toHaveCount(1);
    await expect(page.getByTestId(`contour-${panel}`)).toHaveCount(1);
  }
  expect(await dOf(page, "target-aerial")).toMatch(/^M /);
  expect(await dOf(page, "contour-aerial")).toMatch(/^M /);
  // 두 패널은 같은 표시 영역이라 같은 선이다.
  expect(await dOf(page, "contour-mask")).toBe(
    await dOf(page, "contour-aerial"),
  );
  await expect(page.getByTestId("contour-key")).toHaveText(KEY);
  await expect(page.getByTestId("contour-key-mask")).toHaveText(KEY);
});

test("(2) 도즈와 디포커스를 한 칸 바꾸면 컨투어가 바뀐다. 도즈는 영상을 바꾸지 않는다", async ({
  page,
}) => {
  await open(page);
  const before = await dOf(page, "contour-aerial");
  const image = await pixels(page);

  await commit(page, "dose", "1.01");
  await changesFrom(page, "contour-aerial", before);
  expect(await pixels(page)).toBe(image);

  // 디포커스는 고립 라인에서 본다. 기본 밀집 L/S 120/60의 가장자리는 임계선이 영상 평균과 같아
  // (D-34) 디포커스를 바꿔도 거의 움직이지 않는다(등초점. 0에서 50 nm까지 0.001 nm 아래).
  await open(page, "?p=iso_line");
  const focused = await dOf(page, "contour-aerial");
  await commit(page, "defocus", "1");
  await changesFrom(page, "contour-aerial", focused);
});

test("(3) 인쇄되는 모양이 없으면 열리는 도즈를 말하고, 그 도즈를 넣으면 열린다", async ({
  page,
}) => {
  await open(page, "?p=contact_array");
  await expect(page.getByTestId("contour-aerial")).toHaveAttribute("d", "");
  // 타깃은 인쇄와 상관없이 그린다.
  expect(await dOf(page, "target-aerial")).toMatch(/^M /);
  const key = page.getByTestId("contour-key");
  await expect(key).toHaveText(ALL_RESIST);
  const dose = ALL_RESIST.exec((await key.textContent()) ?? "")?.[1];
  if (!dose) throw new Error("범례 줄에서 도즈를 읽지 못했다");

  // 말한 값보다 한 칸 아래에서는 아직 열리지 않는다.
  const below = (Number(dose) - 0.01).toFixed(2);
  await commit(page, "dose", below);
  await expect(page.getByTestId("control-dose-input")).toHaveValue(below);
  await expect(page.getByTestId("result-status")).toHaveText(
    ko["status.final"],
  );
  await expect(page.getByTestId("contour-aerial")).toHaveAttribute("d", "");

  await commit(page, "dose", dose);
  await expect.poll(() => dOf(page, "contour-aerial")).toMatch(/^M /);
  await expect(key).toHaveText(KEY);
});

test("(4) 계산 타일 전체에서도 컨투어를 그리고 검증 범위 문구는 그대로다", async ({
  page,
}) => {
  await open(page, "?p=iso_line");
  const before = await dOf(page, "contour-aerial");
  await page.getByTestId("view-full").click();
  await changesFrom(page, "contour-aerial", before);
  // 끝이 없는 선이라 새 창의 컨투어는 플롯의 위에서 아래까지다. 관심 영역의 점을 새 좌표로 옮기기만
  // 했다면 가운데의 30%뿐이다.
  const plot = await box(page, "plot-aerial");
  await expect
    .poll(async () => (await box(page, "contour-aerial")).height / plot.height)
    .toBeGreaterThan(0.9);
  await expect(page.getByTestId("result-status")).toHaveText(
    ko["status.final"],
  );
  await expect(page.getByTestId("verified-caption")).toHaveText(
    ko["view.caption.verified"]({ half: "600" }),
  );
});

test("(5) L 형상의 컨투어는 타깃 위에 있다", async ({ page }) => {
  await open(page, "?p=l_shape");
  const target = await box(page, "target-aerial");
  const contour = await box(page, "contour-aerial");
  const cx = contour.x + contour.width / 2;
  const cy = contour.y + contour.height / 2;
  expect(cx).toBeGreaterThan(target.x);
  expect(cx).toBeLessThan(target.x + target.width);
  expect(cy).toBeGreaterThan(target.y);
  expect(cy).toBeLessThan(target.y + target.height);
});

test("(6) 계산할 수 없는 값에서는 옛 컨투어를 지금 결과처럼 그리지 않는다", async ({
  page,
}) => {
  // 처음부터 계산할 수 없으면 그릴 것이 없다.
  await openAnalysis(page, "./?na=2");
  await expect(page.getByTestId("control-na-error")).toBeVisible();
  await expect(page.getByTestId("contour-aerial")).toHaveCount(0);
  await expect(page.getByTestId("target-aerial")).toHaveCount(0);

  // 계산한 뒤에 계산할 수 없는 값을 넣으면 옛 그림은 흐려지고 선은 숨는다.
  await commit(page, "na", "1.2");
  await expect(page.getByTestId("contour-aerial")).toHaveCount(1);
  await commit(page, "na", "2");
  await expect(page.getByTestId("control-na-error")).toBeVisible();
  await expect(page.getByTestId("contour-aerial")).toHaveCount(0);
  await expect(page.getByTestId("contour-mask")).toHaveCount(0);
  await expect(page.getByTestId("plot-aerial").locator("canvas")).toHaveCSS(
    "opacity",
    "0.4",
  );

  await commit(page, "na", "1.2");
  await expect.poll(() => dOf(page, "contour-aerial")).toMatch(/^M /);
});

// 확산 길이(D-32, D-35). 기본 밀집 L/S 120/60은 임계선이 영상 평균과 같아(D-34) 가장자리가 확산
// 길이에 거의 움직이지 않는다. 컨투어가 따라가는지는 고립 라인에서 본다.

const diffusion = (page: Page) => page.getByTestId("control-diffusion-input");

const diffusionUp = (page: Page) =>
  page
    .getByTestId("control-diffusion-slider")
    .getByRole("slider")
    .press("ArrowRight");

const urlParam = (page: Page, key: string) =>
  new URL(page.url()).searchParams.get(key);

/** 지금부터 "계산 중…"이 한 번이라도 그려졌는지를 적는다. */
const watchComputing = (page: Page) =>
  page.evaluate(() => {
    const t = window as unknown as { sawComputing: boolean };
    t.sawComputing = false;
    new MutationObserver(() => {
      if (document.querySelector('[data-testid="status-computing"]')) {
        t.sawComputing = true;
      }
    }).observe(document.body, { childList: true, subtree: true });
  });

const sawComputing = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { sawComputing: boolean }).sawComputing,
  );

test("(7) 확산 길이를 한 칸 바꾸면 컨투어만 바뀐다. 영상과 상태 칩은 그대로다", async ({
  page,
}) => {
  await open(page, "?p=iso_line");
  const group = page.locator("#resist-group");
  await expect(group.getByTestId("control-diffusion-slider")).toBeVisible();
  await expect(group.getByTestId("control-diffusion-input")).toHaveValue("5");
  const status = page.getByTestId("result-status");
  await expect(status).toHaveText(ko["status.final"]);
  const before = await dOf(page, "contour-aerial");
  const image = await pixels(page);

  await watchComputing(page);
  await diffusionUp(page);
  await expect(diffusion(page)).toHaveValue("6");
  await changesFrom(page, "contour-aerial", before);
  expect(await pixels(page)).toBe(image);
  await expect(status).toHaveText(ko["status.final"]);
  expect(await sawComputing(page)).toBe(false);
});

test("(8) 확산 길이는 주소의 diff에 실리고, 다시 열면 그대로다", async ({
  page,
}) => {
  await open(page);
  await diffusionUp(page);
  await expect.poll(() => urlParam(page, "diff")).toBe("6");
  await page.reload();
  await expect(page.getByTestId("stat-center")).toHaveText(/\d\.\d{4}/);
  await expect(diffusion(page)).toHaveValue("6");

  await open(page, "?diff=20");
  await expect(diffusion(page)).toHaveValue("20");
});

test("(9) 범위 밖의 확산 길이 링크는 알리고 계산하지 않는다", async ({
  page,
}) => {
  await openAnalysis(page, "./?diff=999");
  await expect(page.getByTestId("link-notice")).toContainText(
    ko["link.invalid"],
  );
  await expect(page.getByTestId("control-diffusion-error")).toBeVisible();
  await expect(diffusion(page)).toHaveValue("999");
  await expect(page.getByTestId("contour-aerial")).toHaveCount(0);
});

test("(10) 확산 길이는 프리셋, 치수와 광학의 되돌리기에 남고 레지스트 되돌리기만 되돌린다", async ({
  page,
}) => {
  await open(page);
  const reset = page.getByTestId("resist-reset");
  await expect(reset).toHaveAccessibleName("레지스트를 기본값으로 되돌리기");
  await expect(reset).toHaveAttribute("aria-disabled", "true");
  await commit(page, "diffusion", "20");
  await expect(reset).not.toHaveAttribute("aria-disabled", "true");

  await page.getByTestId("preset-radio-iso_line").click();
  await expect(page.getByTestId("preset-radio-iso_line")).toBeChecked();
  await expect(diffusion(page)).toHaveValue("20");

  await commit(page, "cd", "80");
  await page.getByTestId("controls-reset").click();
  await expect(page.getByTestId("controls-reset")).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await expect(diffusion(page)).toHaveValue("20");

  await commit(page, "na", "1.2");
  await page.getByTestId("optics-reset").click();
  await expect(page.getByTestId("control-na-input")).toHaveValue("1.35");
  await expect(diffusion(page)).toHaveValue("20");

  await reset.click();
  await expect(diffusion(page)).toHaveValue("5");
  await expect(reset).toHaveAttribute("aria-disabled", "true");
});

// 컷라인 그래프의 "확산 뒤 세기" 곡선(02.1-UI-SPEC "2D 분석에 더하는 것"). 임계선이 이 곡선과 만나는
// 곳이 인쇄 컨투어다. 기본 밀집 L/S는 임계선과 만나는 자리가 확산에 움직이지 않지만 곡선의 대비는
// 줄어 곡선 자체는 바뀐다.

/** aerial 곡선의 표본. x는 플롯 가로 백분율, y는 플롯 높이에 대한 비율이다. */
const aerialPoints = async (page: Page) =>
  (
    (await page
      .getByTestId("cutline-curve")
      .locator("polyline")
      .getAttribute("points")) ?? ""
  )
    .split(" ")
    .map((p) => p.split(",").map(Number) as [number, number]);

/** 확산 뒤 곡선의 표본. 좌표 변환은 aerial 곡선과 같다. */
const resistPoints = async (page: Page) =>
  [...(await dOf(page, "plot-resist-curve")).matchAll(/[ML] (\S+),(\S+)/g)].map(
    (m) => [Number(m[1]), Number(m[2])] as [number, number],
  );

/** 곡선의 세로 비율을 강도로 되돌린다. 1.2는 색 범위의 상한이자 y축의 끝이다. */
const intensityAt = (ratio: number) => (1 - ratio) * 1.2;

const LEVEL = 0.3131;
const RESIST_READOUT =
  /^x (-?\d+\.\d) nm · 강도 (\d\.\d{4}) · 확산 뒤 (\d\.\d{4}) · 임계선 (위|아래)$/;

test("(11) 확산 길이가 0보다 크면 확산 뒤 곡선과 범례가 있고, 0이면 없다", async ({
  page,
}) => {
  await open(page);
  const curve = page.getByTestId("plot-resist-curve");
  await expect(curve).toHaveCount(1);
  await expect(curve).toHaveCSS("stroke", "rgb(231, 102, 36)");
  await expect(curve).toHaveCSS("stroke-width", "2px");
  await expect(curve).toHaveCSS("fill", "none");
  const aerial = await aerialPoints(page);
  const resist = await resistPoints(page);
  expect(resist).toHaveLength(513);
  expect(resist.map((p) => p[0])).toEqual(aerial.map((p) => p[0]));
  expect(resist.map((p) => p[1])).not.toEqual(aerial.map((p) => p[1]));
  await expect(page.getByTestId("graph-key")).toHaveText(ko["graph.key"]);
  // 범례 한 줄은 그래프의 높이를 바꾸지 않는다.
  const height = (await box(page, "plot-cutline")).height;

  await commit(page, "diffusion", "0");
  await expect(curve).toHaveCount(0);
  await expect(page.getByTestId("graph-key")).toHaveCount(0);
  await expect(page.getByTestId("cutline-curve")).toHaveCount(1);
  expect((await box(page, "plot-cutline")).height).toBe(height);
});

test("(12) 확산 길이를 한 칸 바꾸면 확산 뒤 곡선만 바뀌고 aerial 곡선은 그대로다", async ({
  page,
}) => {
  await open(page);
  const before = await dOf(page, "plot-resist-curve");
  const aerial = await aerialPoints(page);
  await diffusionUp(page);
  await changesFrom(page, "plot-resist-curve", before);
  expect(await aerialPoints(page)).toEqual(aerial);
});

test("(13) 그래프 읽기값은 강도와 확산 뒤 세기를 함께 보이고 확산 뒤 값으로 위와 아래를 정한다", async ({
  page,
}) => {
  // 고립 라인에 긴 확산이면 aerial은 임계선 아래인데 확산 뒤는 위인(또는 그 반대인) 자리가 생긴다.
  // 그런 자리여야 어느 값으로 정하는지가 드러난다.
  await open(page, "?p=iso_line&diff=40");
  const aerial = await aerialPoints(page);
  const resist = await resistPoints(page);
  const split = aerial.flatMap((p, i) =>
    intensityAt(p[1]) >= LEVEL !== intensityAt(resist[i][1]) >= LEVEL
      ? [i]
      : [],
  );
  expect(split.length).toBeGreaterThan(4);
  const at = split[Math.floor(split.length / 2)];

  const readout = page.getByTestId("readout-cutline");
  const graph = page.getByTestId("plot-cutline");
  await graph.scrollIntoViewIfNeeded();
  const g = await box(page, "plot-cutline");
  await page.mouse.move(g.x + (aerial[at][0] / 100) * g.width, g.y + 20);
  await expect(readout).toHaveText(RESIST_READOUT);
  const [, , i, j, word] = RESIST_READOUT.exec(await readout.innerText()) ?? [];
  expect(Number(i) >= LEVEL).not.toBe(Number(j) >= LEVEL);
  expect(word).toBe(Number(j) >= LEVEL ? "위" : "아래");

  // 읽기값의 두 수는 같은 자리의 두 곡선 표본과 같다. x 0은 513점의 가운데 표본이다.
  await graph.focus();
  await page.keyboard.press("Home");
  await expect(readout).toContainText("x 0.0 nm");
  const middle = RESIST_READOUT.exec(await readout.innerText()) ?? [];
  expect(
    Math.abs(Number(middle[2]) - intensityAt(aerial[256][1])),
  ).toBeLessThanOrEqual(6e-5);
  expect(
    Math.abs(Number(middle[3]) - intensityAt(resist[256][1])),
  ).toBeLessThanOrEqual(6e-5);
  expect(middle[4]).toBe(Number(middle[3]) >= LEVEL ? "위" : "아래");

  // 확산이 0이면 Phase 2의 문장 그대로다.
  await commit(page, "diffusion", "0");
  await expect(page.getByTestId("plot-resist-curve")).toHaveCount(0);
  await graph.focus();
  await page.keyboard.press("Home");
  await expect(readout).toHaveText(
    /^x 0\.0 nm · 강도 \d\.\d{4} · 임계선 (위|아래)$/,
  );
});

test("(14) 광학 조건에 확산 길이와 두께가 있고, 열리지 않는 콘택은 띠가 전면 남음을 말한다", async ({
  page,
}) => {
  await open(page);
  const panel = page.getByTestId("conditions-panel");
  const diffusionRow = page.getByTestId("conditions-diffusion");
  await expect(panel).toContainText(ko["conditions.diffusion"]);
  await expect(panel).toContainText(ko["conditions.thickness"]);
  await expect(diffusionRow).toHaveText("5 nm (가우시안 표준편차)");
  await expect(page.getByTestId("conditions-thickness")).toHaveText(
    "90 nm (예시 값. 그림에만 씁니다)",
  );
  // 읽기 전용이다.
  await expect(panel.locator("input, button")).toHaveCount(0);
  await commit(page, "diffusion", "20");
  await expect(diffusionRow).toHaveText("20 nm (가우시안 표준편차)");
  await expect(page.getByTestId("rail-wafer")).toHaveAccessibleName(
    "웨이퍼 확산 20 nm · 도즈 1.00",
  );

  await open(page, "?p=contact_array");
  await expect(page.getByTestId("rail-wafer")).toHaveAccessibleName(
    `웨이퍼 ${ko["rail.wafer.all_resist"]}`,
  );
});
