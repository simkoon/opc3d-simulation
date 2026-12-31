import { expect, type Locator, type Page, test } from "@playwright/test";
import { ko } from "../src/i18n/ko";
import { hold, installHold, release } from "./hold";
import { openAnalysis } from "./open";

// 컷라인 그래프와 임계선의 e2e(성공 기준 2와 4의 그래프). 값을 바꾼 뒤에는 화면의 글자나 속성이
// 바뀔 때까지 기다린다(고정 sleep 없음).

let consoleErrors: string[] = [];

test.beforeEach(async ({ page }) => {
  consoleErrors = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(String(err)));
  await openAnalysis(page, "./");
  await expect(page.getByTestId("stat-center")).toHaveText(/\d\.\d{4}/);
});

test.afterEach(() => {
  expect(consoleErrors).toEqual([]);
});

/**
 * 1280 × 720에서 컷라인 그래프의 플롯은 화면 아래에 있다(UI-SPEC: 제목만 보인다).
 * 마우스를 올리기 전에 대상을 화면에 넣고 그 자리를 잰다.
 */
async function shown(page: Page, testId: string) {
  await page.getByTestId(testId).scrollIntoViewIfNeeded();
  return box(page, testId);
}

async function box(page: Page, testId: string) {
  const b = await page.getByTestId(testId).boundingBox();
  if (!b) throw new Error(`${testId}의 위치를 알 수 없다`);
  return b;
}

/** 눈금 글자와 그 가운데의 화면 x */
const ticks = (axis: Locator) =>
  axis.locator("[data-tick]").evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      return { text: el.textContent ?? "", x: r.x + r.width / 2 };
    }),
  );
const tickTexts = async (axis: Locator) =>
  (await ticks(axis)).map((t) => t.text);

async function commit(page: Page, field: string, value: string) {
  const input = page.getByTestId(`control-${field}-input`);
  await input.fill(value);
  await input.press("Enter");
}

/** 컷라인 위치 칸에 값을 넣는다. */
async function commitCut(page: Page, value: string) {
  const input = page.getByTestId("cutline-position-input");
  await input.fill(value);
  await input.press("Enter");
}

/** 슬라이더를 포인터로 잡는다. 놓지 않는다. */
async function grab(page: Page, field: string) {
  const b = await box(page, `control-${field}-slider`);
  const y = b.y + b.height / 2;
  await page.mouse.move(b.x + b.width / 2, y);
  await page.mouse.down();
  return { to: (at: number) => page.mouse.move(b.x + b.width * at, y) };
}

const thresholdY = async (page: Page) =>
  (await box(page, "threshold-line")).y - (await box(page, "plot-cutline")).y;

const curvePoints = (page: Page) =>
  page.getByTestId("cutline-curve").locator("polyline").getAttribute("points");

const canvasPixels = (page: Page) =>
  page
    .getByTestId("plot-aerial")
    .locator("canvas")
    .evaluate((c) => (c as HTMLCanvasElement).toDataURL());

const statTexts = (page: Page) =>
  Promise.all(
    ["stat-min", "stat-max", "stat-center"].map((id) =>
      page.getByTestId(id).innerText(),
    ),
  );

test("(1) 그래프의 x 위치와 눈금이 aerial 히트맵과 같다", async ({ page }) => {
  await expect(page.getByTestId("cutline-curve")).toBeVisible();
  const heat = await box(page, "plot-aerial");
  const graph = await box(page, "plot-cutline");
  expect(Math.abs(graph.x - heat.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(graph.width - heat.width)).toBeLessThanOrEqual(1);
  expect(graph.height).toBe(176);
  const want = await ticks(page.getByTestId("axis-x-aerial"));
  const got = await ticks(page.getByTestId("axis-x-cutline"));
  expect(got.map((t) => t.text)).toEqual(want.map((t) => t.text));
  for (const [i, t] of got.entries()) {
    expect(Math.abs(t.x - want[i].x)).toBeLessThanOrEqual(1);
  }
  await expect(page.getByTestId("axis-x-cutline")).toContainText("x (nm)");
  await expect(page.getByTestId("plot-cutline")).toHaveAttribute(
    "aria-label",
    /^컷라인 강도 그래프, y = 0 nm\. 최소 \d\.\d{4}, 최대 \d\.\d{4}, 임계선 0\.3131\. 좌우 방향키로 값을 읽을 수 있습니다\.$/,
  );
});

test("(2) 곡선은 513점이고 양 끝이 플롯의 양 끝이다", async ({ page }) => {
  const points = ((await curvePoints(page)) ?? "").split(" ");
  expect(points).toHaveLength(513);
  expect(Number(points[0].split(",")[0])).toBeCloseTo(0, 6);
  expect(Number(points[512].split(",")[0])).toBeCloseTo(100, 6);
});

test("(3) 도즈는 임계선과 컨투어만 옮기고 통계, 히트맵, 곡선, 상태 칩은 그대로다", async ({
  page,
}) => {
  await expect(page.getByTestId("threshold-explain")).toHaveText(
    "임계선 = 임계값 0.3131 ÷ 도즈 1.00 = 0.3131. 확산 뒤의 세기가 이 선을 넘는 곳의 레지스트가 없어집니다. 히트맵과 통계는 도즈로 바뀌지 않습니다.",
  );
  const before = {
    y: await thresholdY(page),
    stats: await statTexts(page),
    pixels: await canvasPixels(page),
    points: await curvePoints(page),
  };
  await commit(page, "dose", "1.25");
  const explain = page.getByTestId("threshold-explain");
  for (const part of ["0.3131", "1.25", "0.2505"]) {
    await expect(explain).toContainText(part);
  }
  // 값이 작아지면 선은 아래로 간다.
  expect(await thresholdY(page)).toBeGreaterThan(before.y + 1);
  expect(await statTexts(page)).toEqual(before.stats);
  expect(await canvasPixels(page)).toBe(before.pixels);
  expect(await curvePoints(page)).toBe(before.points);
  await expect(page.getByTestId("result-status")).toHaveText(
    ko["status.final"],
  );
  await expect(page.getByTestId("dose-hint")).toHaveText(
    "도즈는 임계선과 인쇄 컨투어를 옮깁니다.",
  );
});

/** 화면 낭독기용 live 영역의 글자가 바뀔 때마다 적는다. 돌려주는 함수는 지금까지의 기록이다. */
async function watchAnnouncements(page: Page) {
  await page.evaluate(() => {
    const region = document.querySelector("p.sr-only[aria-live]");
    if (!region) throw new Error("live 영역이 없다");
    const log: string[] = [];
    (window as unknown as { __announced: string[] }).__announced = log;
    new MutationObserver(() => log.push(region.textContent ?? "")).observe(
      region,
      { childList: true, characterData: true, subtree: true },
    );
  });
  return () =>
    page.evaluate(
      () => (window as unknown as { __announced: string[] }).__announced,
    );
}

test("(3b) 도즈를 방향키로 옮겨도 계산 완료를 다시 알리지 않는다", async ({
  page,
}) => {
  const announced = await watchAnnouncements(page);
  const explain = page.getByTestId("threshold-explain");
  const thumb = page.getByTestId("control-dose-slider").getByRole("slider");
  await thumb.focus();
  for (const dose of ["1.01", "1.02", "1.03"]) {
    await thumb.press("ArrowRight");
    await expect(explain).toContainText(`도즈 ${dose}`);
  }
  expect(await announced()).toEqual([]);
  // 영상이 바뀌는 값은 지금처럼 다시 알린다.
  await commit(page, "cd", "70");
  await expect.poll(announced).toContain(ko["status.done_sr"]);
});

test("(4) 느린 패턴에서 도즈를 끌어도 최종 영상이 그대로다", async ({
  page,
}) => {
  await page.getByTestId("preset-radio-l_shape").click();
  await expect(page.getByTestId("axis-x-cutline")).toBeVisible();
  await expect(page.getByTestId("plot-cutline")).toHaveAttribute(
    "aria-label",
    /y = 250 nm/,
  );
  const status = page.getByTestId("result-status");
  await expect(status).toHaveText(ko["status.final"]);
  const before = { stats: await statTexts(page), y: await thresholdY(page) };
  const pixels = await canvasPixels(page);
  const slider = await grab(page, "dose");
  for (const at of [0.6, 0.75, 0.9]) {
    await slider.to(at);
    await expect(status).toHaveText(ko["status.final"]);
  }
  await expect.poll(() => thresholdY(page)).toBeGreaterThan(before.y + 1);
  expect(await statTexts(page)).toEqual(before.stats);
  expect(await canvasPixels(page)).toBe(pixels);
  await page.mouse.up();
  await expect(status).toHaveText(ko["status.final"]);
});

test("(5) 라인 엔드는 세로선으로 시작하고 가로축이 y다", async ({ page }) => {
  await page.getByTestId("preset-radio-line_end").click();
  await expect(page.getByTestId("axis-x-cutline")).toContainText("y (nm)");
  await expect(page.getByTestId("plot-cutline")).toHaveAttribute(
    "aria-label",
    /x = 0 nm/,
  );
  // 히트맵의 선은 세로다: 위에서 아래까지이고 가운데를 지난다.
  for (const panel of ["mask", "aerial"]) {
    const line = page.getByTestId(`cutline-${panel}`).locator("line").last();
    await expect(line).toHaveAttribute("x1", "50%");
    await expect(line).toHaveAttribute("x2", "50%");
    await expect(line).toHaveAttribute("y2", "100%");
  }
});

test("(6) 계산되지 않음이면 곡선과 임계선을 흐리게 남긴다", async ({
  page,
}) => {
  const curve = page.getByTestId("cutline-curve");
  const line = page.getByTestId("threshold-line");
  await expect(curve).toHaveCSS("opacity", "1");
  const points = await curvePoints(page);
  await commit(page, "cd", "500");
  await expect(page.getByTestId("result-status")).toHaveText("계산되지 않음");
  await expect(curve).toHaveCSS("opacity", "0.4");
  await expect(line).toHaveCSS("opacity", "0.4");
  expect(await curvePoints(page)).toBe(points);
});

test("(7) 전체 보기면 그래프의 범위와 눈금이 함께 바뀐다", async ({ page }) => {
  const axis = page.getByTestId("axis-x-cutline");
  const roi = await tickTexts(axis);
  await page.getByTestId("view-full").click();
  await expect.poll(() => tickTexts(axis)).not.toEqual(roi);
  expect(await tickTexts(axis)).toEqual(
    await tickTexts(page.getByTestId("axis-x-aerial")),
  );
  // 새 범위의 표본이 오면 곡선이 다시 양 끝까지 간다.
  await expect
    .poll(async () => {
      const points = ((await curvePoints(page)) ?? "").split(" ");
      return Number(points[0].split(",")[0]).toFixed(3);
    })
    .toBe("0.000");
});

// 컷라인 옮기기와 그래프 읽기. 밀집 L/S의 관심 영역은 1200 nm이고 처음 컷라인은 y = 0이다.
const SPAN_NM = 1200;

const positionInput = (page: Page) =>
  page.getByTestId("cutline-position-input");
const handle = (page: Page) => page.getByTestId("cutline-handle");
const graph = (page: Page) => page.getByTestId("plot-cutline");

/** 새 자리의 표본이 그래프에 그려질 때까지 기다린다. */
const drawnAt = (page: Page, text: string) =>
  expect(graph(page)).toHaveAttribute(
    "aria-label",
    new RegExp(`, ${text} nm\\.`),
  );

/** aerial 플롯의 가운데(처음 컷라인)를 잡는다. 놓지 않는다. */
async function grabCut(page: Page) {
  const b = await box(page, "plot-aerial");
  const x = b.x + b.width * 0.3;
  const y = b.y + b.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  return {
    /** 위로 nm만큼 끈 자리로 옮긴다. */
    up: (nm: number) => page.mouse.move(x, y - (b.width * nm) / SPAN_NM),
  };
}

/** 워커로 나간 메시지의 type을 모은다. 페이지를 다시 연다. */
async function watchRequests(page: Page) {
  await page.addInitScript(() => {
    const sent: string[] = [];
    (window as unknown as { __sent: string[] }).__sent = sent;
    const post = Worker.prototype.postMessage as (
      this: Worker,
      message: { type: string },
    ) => void;
    Worker.prototype.postMessage = function (
      this: Worker,
      message: { type: string },
    ) {
      sent.push(message.type);
      post.call(this, message);
    } as Worker["postMessage"];
  });
  await page.reload();
  await expect(page.getByTestId("stat-center")).toHaveText(/\d\.\d{4}/);
  return () =>
    page.evaluate(() => (window as unknown as { __sent: string[] }).__sent);
}

// 밀집 L/S의 라인은 y를 따라 변하지 않아 가로선의 곡선이 어느 y에서나 같다. y를 따라 변하는 콘택도
// 함께 본다.
for (const { preset, varies } of [
  { preset: "dense_ls", varies: false },
  { preset: "contact_array", varies: true },
]) {
  test(`(8) ${preset}: 끌기, 방향키, 숫자 입력이 같은 위치와 같은 곡선을 만든다`, async ({
    page,
  }) => {
    if (preset !== "dense_ls") {
      await page.getByTestId(`preset-radio-${preset}`).click();
      await expect(page.getByTestId("result-status")).toHaveText(
        ko["status.final"],
      );
      await expect(page.getByTestId("stats-anchor")).toContainText("구멍");
    }
    const start = await curvePoints(page);
    const drag = await grabCut(page);
    await drag.up(100);
    await page.mouse.up();
    await expect(positionInput(page)).toHaveValue("100");
    await expect(handle(page)).toHaveAttribute("aria-valuenow", "100");
    await drawnAt(page, "y = 100");
    const dragged = await curvePoints(page);
    if (varies) expect(dragged).not.toBe(start);

    await commitCut(page, "0");
    await drawnAt(page, "y = 0");
    await handle(page).focus();
    for (let i = 0; i < 10; i += 1) await page.keyboard.press("Shift+ArrowUp");
    await expect(positionInput(page)).toHaveValue("100");
    await drawnAt(page, "y = 100");
    expect(await curvePoints(page)).toBe(dragged);

    await commitCut(page, "0");
    await drawnAt(page, "y = 0");
    await commitCut(page, "100");
    await expect(handle(page)).toHaveAttribute("aria-valuenow", "100");
    await drawnAt(page, "y = 100");
    expect(await curvePoints(page)).toBe(dragged);
    // 두 히트맵의 선이 같이 올라갔다.
    for (const panel of ["mask", "aerial"]) {
      const line = page.getByTestId(`cutline-${panel}`).locator("line").last();
      expect(
        Number((await line.getAttribute("y1"))?.replace("%", "")),
      ).toBeCloseTo(50 - (100 / SPAN_NM) * 100, 6);
    }
  });
}

test("(9) 끄는 동안 상태 칩은 그대로이고 compute가 나가지 않는다", async ({
  page,
}) => {
  const sent = await watchRequests(page);
  const before = (await sent()).length;
  const drag = await grabCut(page);
  const status = page.getByTestId("result-status");
  for (const nm of [40, 80, 120, 160]) {
    await drag.up(nm);
    await expect(positionInput(page)).toHaveValue(String(nm));
    await expect(status).toHaveText(ko["status.final"]);
  }
  await drawnAt(page, "y = 160");
  // 끄는 중에는 십자선을 숨기고 읽기값 줄에 컷라인의 자리를 보인다.
  await expect(page.getByTestId("crosshair-aerial")).toHaveCount(0);
  await expect(page.getByTestId("readout-aerial")).toHaveText(
    "컷라인 y = 160 nm",
  );
  await page.mouse.up();
  await expect(page.getByTestId("crosshair-aerial")).toBeVisible();
  const during = (await sent()).slice(before);
  expect(during).toContain("cutline");
  expect(during).not.toContain("compute");
});

test("(10) 끄는 중 Esc는 시작 위치로 되돌리고 그 뒤의 움직임은 따라오지 않는다", async ({
  page,
}) => {
  await commitCut(page, "30");
  await drawnAt(page, "y = 30");
  const b = await box(page, "plot-aerial");
  const y = b.y + b.height / 2 - (b.width * 30) / SPAN_NM;
  await page.mouse.move(b.x + b.width * 0.3, y);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width * 0.3, y - 60);
  await expect(positionInput(page)).not.toHaveValue("30");
  await page.keyboard.press("Escape");
  await expect(positionInput(page)).toHaveValue("30");
  await page.mouse.move(b.x + b.width * 0.3, y - 90);
  await expect(page.getByTestId("readout-aerial")).toContainText("강도");
  await expect(positionInput(page)).toHaveValue("30");
  await page.mouse.up();
  await drawnAt(page, "y = 30");
});

test("(11) 선 위에서도 값을 읽고, 선에서 12px 밖은 끌리지 않는다", async ({
  page,
}) => {
  const core = page.getByTestId("cutline-aerial").locator("line").last();
  const input = page.getByTestId("plot-interact-aerial");
  await page.getByTestId("plot-aerial").hover();
  await expect(page.getByTestId("readout-aerial")).toContainText("강도");
  await expect(page.getByTestId("crosshair-aerial")).toBeVisible();
  await expect(input).toHaveCSS("cursor", "ns-resize");
  await expect(core).toHaveAttribute("stroke-width", "3");

  const b = await box(page, "plot-aerial");
  const x = b.x + b.width * 0.3;
  const y = b.y + b.height / 2;
  await page.mouse.move(x, y - 16);
  await expect(input).not.toHaveCSS("cursor", "ns-resize");
  await expect(core).toHaveAttribute("stroke-width", "2");
  await page.mouse.down();
  await page.mouse.move(x, y - 80);
  await expect(page.getByTestId("readout-aerial")).toContainText("강도");
  await page.mouse.up();
  await expect(positionInput(page)).toHaveValue("0");

  // 마스크 패널에서도 끌 수 있다.
  const m = await box(page, "plot-mask");
  await page.mouse.move(m.x + m.width * 0.3, m.y + m.height / 2);
  await page.mouse.down();
  await page.mouse.move(m.x + m.width * 0.3, m.y + m.height / 2 - 40);
  await page.mouse.up();
  await expect(positionInput(page)).not.toHaveValue("0");
});

test("(12) 방향을 바꾸면 축 이름이 따라 바뀌고 위치는 0이다", async ({
  page,
}) => {
  await page.getByTestId("preset-radio-line_end").click();
  await expect(page.getByTestId("axis-x-cutline")).toContainText("y (nm)");
  await commitCut(page, "50");
  await drawnAt(page, "x = 50");
  await page.getByTestId("cutline-horizontal").click();
  await expect(page.getByTestId("axis-x-cutline")).toContainText("x (nm)");
  await expect(positionInput(page)).toHaveValue("0");
  await drawnAt(page, "y = 0");
  // 선택된 항목을 다시 눌러도 선택이 풀리지 않고 위치가 그대로다.
  await commitCut(page, "20");
  await page.getByTestId("cutline-horizontal").click();
  await expect(positionInput(page)).toHaveValue("20");
  await page.getByTestId("cutline-vertical").click();
  await expect(page.getByTestId("axis-x-cutline")).toContainText("y (nm)");
  await expect(positionInput(page)).toHaveValue("0");
});

test("(13) 위치 칸의 범위 밖 값은 끝으로 당기고 숫자가 아니면 직전 값이다", async ({
  page,
}) => {
  await commitCut(page, "9999");
  await expect(positionInput(page)).toHaveValue("600");
  await commitCut(page, "9999");
  await expect(positionInput(page)).toHaveValue("600");
  await commitCut(page, "abc");
  await expect(positionInput(page)).toHaveValue("600");
  await commitCut(page, "-9999");
  await expect(positionInput(page)).toHaveValue("\u2212600");
  await commitCut(page, "");
  await expect(positionInput(page)).toHaveValue("\u2212600");
  await expect(page.getByTestId("result-status")).toHaveText(
    ko["status.final"],
  );
});

test("(14) 그래프에서 컷라인 위의 값을 읽는다", async ({ page }) => {
  await commitCut(page, "20");
  await drawnAt(page, "y = 20");
  const readout = page.getByTestId("readout-cutline");
  await expect(readout).toHaveText(ko["readout.cutline_placeholder"]);
  const g = await shown(page, "plot-cutline");
  await page.mouse.move(g.x + g.width / 2, g.y + 20);
  // 기본 확산 길이가 0보다 커서 확산 뒤 값이 함께 있다.
  await expect(readout).toContainText(
    /^x 0\.0 nm · 강도 \d\.\d{4} · 확산 뒤 \d\.\d{4} · 임계선 (위|아래)$/,
  );
  // 두 히트맵의 십자선이 컷라인 위에 나온다.
  for (const panel of ["mask", "aerial"]) {
    const cross = page.getByTestId(`crosshair-${panel}`).locator("line").last();
    const cut = page.getByTestId(`cutline-${panel}`).locator("line").last();
    await expect(cross).toBeAttached();
    const across = page
      .getByTestId(`crosshair-${panel}`)
      .locator("line")
      .nth(1);
    expect(await across.getAttribute("y1")).toBe(await cut.getAttribute("y1"));
  }
  // 값은 같은 점의 곡선 표본과 같다(513점의 가운데).
  const value = Number(/강도 (\d\.\d{4})/.exec(await readout.innerText())?.[1]);
  const points = ((await curvePoints(page)) ?? "").split(" ");
  const sampled = (1 - Number(points[256].split(",")[1])) * 1.2;
  expect(Math.abs(value - sampled)).toBeLessThanOrEqual(6e-5);
  // 위와 아래는 확산 뒤 값으로 정한다.
  const blurred = Number(
    /확산 뒤 (\d\.\d{4})/.exec(await readout.innerText())?.[1],
  );
  const word = blurred >= 0.3131 ? "임계선 위" : "임계선 아래";
  await expect(readout).toContainText(word);
  await expect(page.getByTestId("cutline-cursor")).toBeVisible();
  // 히트맵에서 움직여도 그래프의 읽기값은 컷라인 위의 값이다.
  const h = await shown(page, "plot-aerial");
  await page.mouse.move(h.x + h.width / 2, h.y + h.height * 0.2);
  await expect(page.getByTestId("readout-aerial")).toContainText("y 360");
  await expect(readout).toContainText(`x 0.0 nm · 강도 ${value.toFixed(4)}`);
  await page.mouse.move(2, 2);
  await expect(readout).toHaveText(ko["readout.cutline_placeholder"]);
  await expect(page.getByTestId("cutline-cursor")).toHaveCount(0);

  await expect(readout).toHaveAttribute("aria-live", "off");
  await graph(page).focus();
  await expect(readout).toHaveAttribute("aria-live", "polite");
  await page.keyboard.press("ArrowRight");
  await expect(readout).toContainText("x 1.0 nm");
  await page.keyboard.press("Shift+ArrowRight");
  await expect(readout).toContainText("x 11.0 nm");
  await page.keyboard.press("ArrowLeft");
  await expect(readout).toContainText("x 10.0 nm");
  await page.keyboard.press("Escape");
  await expect(readout).toHaveText(ko["readout.cutline_placeholder"]);
});

test("(15) 손잡이는 aerial 플롯 다음의 slider이고 방향키, PageUp, Home, End로 옮긴다", async ({
  page,
}) => {
  const h = handle(page);
  await expect(h).toHaveAttribute("role", "slider");
  await page.getByTestId("plot-interact-aerial").focus();
  await page.keyboard.press("Tab");
  await expect(h).toBeFocused();
  await expect(h).toHaveAttribute("aria-label", "컷라인 위치");
  await expect(h).toHaveAttribute("aria-orientation", "vertical");
  await expect(h).toHaveAttribute("aria-valuemin", "-600");
  await expect(h).toHaveAttribute("aria-valuemax", "600");
  await expect(h).toHaveAttribute("aria-valuetext", "y = 0 nm");
  const y = await page.evaluate(() => window.scrollY);
  const steps: [string, string][] = [
    ["ArrowUp", "1"],
    ["ArrowRight", "2"],
    ["ArrowDown", "1"],
    ["ArrowLeft", "0"],
    ["PageUp", "10"],
    ["Shift+ArrowUp", "20"],
    ["PageDown", "10"],
    ["Home", "-600"],
    ["ArrowDown", "-600"],
    ["End", "600"],
  ];
  for (const [key, value] of steps) {
    await page.keyboard.press(key);
    await expect(h).toHaveAttribute("aria-valuenow", value);
  }
  expect(await page.evaluate(() => window.scrollY)).toBe(y);
  await page.getByTestId("preset-radio-line_end").click();
  await expect(h).toHaveAttribute("aria-orientation", "horizontal");
  await expect(h).toHaveAttribute("aria-valuetext", "x = 0 nm");
});

test("(15b) 플롯, 손잡이, 그래프는 수식 키와 함께 누른 방향키를 브라우저에 넘긴다", async ({
  page,
}) => {
  await page.evaluate(() => {
    const w = window as unknown as { __swallowed: string[] };
    w.__swallowed = [];
    window.addEventListener("keydown", (e) => {
      if (e.defaultPrevented) w.__swallowed.push(e.key);
      // 뒤로 가기 같은 실제 동작은 막는다.
      e.preventDefault();
    });
  });
  const swallowed = () =>
    page.evaluate(
      () => (window as unknown as { __swallowed: string[] }).__swallowed,
    );
  for (const id of [
    "plot-interact-mask",
    "plot-interact-aerial",
    "cutline-handle",
    "plot-cutline",
  ]) {
    await page.getByTestId(id).focus();
    for (const modifier of ["Alt", "Control", "Meta"]) {
      await page.keyboard.press(`${modifier}+ArrowLeft`);
      await page.keyboard.press(`${modifier}+Home`);
    }
    expect(await swallowed(), id).toEqual([]);
  }
  await expect(handle(page)).toHaveAttribute("aria-valuenow", "0");
  // 수식 키가 없으면 그대로 읽고 옮긴다.
  await handle(page).focus();
  await page.keyboard.press("ArrowLeft");
  await expect(handle(page)).toHaveAttribute("aria-valuenow", "-1");
  expect(await swallowed()).toEqual(["ArrowLeft"]);
});

test("(16) 계산되지 않음이면 손잡이, 토글, 입력이 움직이지 않는다", async ({
  page,
}) => {
  await commit(page, "cd", "500");
  await expect(page.getByTestId("result-status")).toHaveText("계산되지 않음");
  for (const id of [
    "cutline-handle",
    "cutline-horizontal",
    "cutline-vertical",
    "cutline-position-input",
  ]) {
    await expect(page.getByTestId(id)).toHaveAttribute("aria-disabled", "true");
  }
  await handle(page).focus();
  await page.keyboard.press("ArrowUp");
  await page.getByTestId("cutline-vertical").click({ force: true });
  const b = await box(page, "plot-aerial");
  await page.mouse.move(b.x + b.width * 0.3, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width * 0.3, b.y + 20);
  await page.mouse.up();
  await expect(handle(page)).toHaveAttribute("aria-valuenow", "0");
  await expect(positionInput(page)).toHaveValue("0");
  await expect(page.getByTestId("axis-x-cutline")).toContainText("x (nm)");
  await expect(page.getByTestId("readout-cutline")).toHaveText(
    ko["readout.stale"],
  );
});

test("(18) 플롯 밖으로 나온 손잡이 반쪽도 범례에 가리지 않고 잡힌다", async ({
  page,
}) => {
  // 손잡이 12px 가운데 6px가 테두리 밖이다. 그 자리의 맨 위 요소가 플롯의 입력이어야 한다.
  const OUT_PX = 4;
  for (const orientation of ["horizontal", "vertical"] as const) {
    await page.getByTestId(`cutline-${orientation}`).click();
    for (const panel of ["mask", "aerial"] as const) {
      // 토글을 누르며 페이지가 밀렸을 수 있다(글꼴이 넓으면 페이지가 길다). `elementFromPoint`는 화면
      // 안의 점만 답하므로 재기 전에 플롯을 화면 가운데에 둔다.
      await page
        .getByTestId(`plot-${panel}`)
        .evaluate((el) => el.scrollIntoView({ block: "center" }));
      const b = await box(page, `plot-${panel}`);
      const cx = b.x + b.width / 2;
      const cy = b.y + b.height / 2;
      const ends =
        orientation === "horizontal"
          ? [
              [b.x - OUT_PX, cy],
              [b.x + b.width + OUT_PX, cy],
            ]
          : [
              [cx, b.y - OUT_PX],
              [cx, b.y + b.height + OUT_PX],
            ];
      for (const [x, y] of ends) {
        const hit = await page.evaluate(
          ([px, py]) =>
            document.elementFromPoint(px, py)?.getAttribute("data-testid"),
          [x, y],
        );
        expect(hit, `${orientation} ${panel} ${x} ${y}`).toBe(
          `plot-interact-${panel}`,
        );
      }
    }
  }
});

test("(19) 새 패턴의 결과를 기다리는 동안 방향 토글은 고를 컷라인을 보인다", async ({
  page,
}) => {
  await installHold(page);
  await page.reload();
  await expect(page.getByTestId("stat-center")).toHaveText(/\d\.\d{4}/);
  await hold(page);

  // 라인 엔드의 첫 컷라인은 세로선이다. 화면의 선은 아직 앞 패턴의 가로선이다.
  await page.getByTestId("preset-radio-line_end").click();
  const horizontal = page.getByTestId("cutline-horizontal");
  const vertical = page.getByTestId("cutline-vertical");
  await expect(vertical).toHaveAttribute("data-state", "on");
  await horizontal.click();
  await expect(horizontal).toHaveAttribute("data-state", "on");

  // 띠의 마스크 칸은 마지막 결과의 패턴이다. 고른 것만으로는 바뀌지 않으므로 새 결과를 기다리는
  // 신호가 된다.
  const drawn = page.getByTestId("rail-mask");
  await expect(drawn).toContainText(ko["preset.dense_ls.name"]);
  await release(page);
  await expect(drawn).toContainText(ko["preset.line_end.name"]);
  await expect(horizontal).toHaveAttribute("data-state", "on");
  await expect(
    page.locator('[data-testid="cutline-aerial"] line').last(),
  ).toHaveAttribute("y1", "50%");
});

test("(19b) 새 패턴의 결과를 기다리는 동안 앞 패턴의 선을 잡아 옮길 수 없다", async ({
  page,
}) => {
  await installHold(page);
  await page.reload();
  await expect(page.getByTestId("stat-center")).toHaveText(/\d\.\d{4}/);
  await hold(page);
  // 두 패턴 모두 첫 컷라인이 y = 0인 가로선이다.
  await page.getByTestId("preset-radio-iso_line").click();
  await expect(page.getByTestId("preset-radio-iso_line")).toBeChecked();
  await handle(page).focus();
  await page.keyboard.press("ArrowUp");
  const b = await box(page, "plot-aerial");
  await page.mouse.move(b.x + b.width * 0.3, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width * 0.3, b.y + 20, { steps: 4 });
  await page.mouse.up();
  await expect(positionInput(page)).toHaveValue("0");

  await release(page);
  await expect(page.getByTestId("rail-mask")).toContainText(
    ko["preset.iso_line.name"],
  );
  await expect(handle(page)).toHaveAttribute("aria-valuenow", "0");
  await handle(page).focus();
  await page.keyboard.press("ArrowUp");
  await expect(handle(page)).toHaveAttribute("aria-valuenow", "1");
});

test.describe("터치", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 780 } });

  /**
   * 손가락으로 (x, y)에서 위로 px만큼 민다. Input.synthesizeScrollGesture는 리눅스의 헤드리스
   * Chromium에서 아무것도 움직이지 않아 손가락 이벤트를 직접 보낸다.
   */
  async function swipeUp(page: Page, x: number, y: number, px: number) {
    const cdp = await page.context().newCDPSession(page);
    const touch = (
      type: "touchStart" | "touchMove" | "touchEnd",
      touchPoints: { x: number; y: number }[],
    ) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
    await touch("touchStart", [{ x, y }]);
    for (let moved = 5; moved <= px; moved += 5) {
      await touch("touchMove", [{ x, y: y - moved }]);
    }
    await touch("touchEnd", []);
    // 관성으로 더 움직이는 동안 다음 손가락을 대지 않게, 10프레임 동안 자리가 같을 때까지 기다린다.
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          let last = window.scrollY;
          let still = 0;
          const frame = () => {
            still = window.scrollY === last ? still + 1 : 0;
            last = window.scrollY;
            if (still >= 10) resolve();
            else requestAnimationFrame(frame);
          };
          requestAnimationFrame(frame);
        }),
    );
    await cdp.detach();
  }

  test("(17) 띠 밖을 쓸면 페이지가 스크롤되고, 띠에서 시작하면 컷라인을 끈다", async ({
    page,
  }) => {
    await page.getByTestId("plot-aerial").scrollIntoViewIfNeeded();
    const scrollY = () => page.evaluate(() => Math.round(window.scrollY));
    let b = await box(page, "plot-aerial");
    const before = await scrollY();
    await swipeUp(page, b.x + b.width * 0.3, b.y + b.height * 0.8, 60);
    await expect.poll(scrollY).toBeGreaterThan(before + 20);
    await expect(positionInput(page)).toHaveValue("0");

    b = await box(page, "plot-aerial");
    const settled = await scrollY();
    // 선에서 18px 아래: 마우스의 띠(12px) 밖이고 터치의 띠(22px) 안이다.
    await swipeUp(page, b.x + b.width * 0.3, b.y + b.height / 2 + 18, 60);
    await expect(positionInput(page)).not.toHaveValue("0");
    expect(Number(await positionInput(page).inputValue())).toBeGreaterThan(50);
    expect(await scrollY()).toBe(settled);

    // 톡 누르면 그 자리를 읽는다.
    await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height * 0.8);
    await expect(page.getByTestId("readout-aerial")).toContainText("강도");
  });
});

test("(20) 커서가 컷라인 위에 있으면 컷라인을 가로지르는 십자선만 긋는다", async ({
  page,
}) => {
  // 칠하는 선만 센다. 선마다 후광과 심, 두 요소다.
  const painted = (panel: string) =>
    page
      .getByTestId(`crosshair-${panel}`)
      .locator("line:not([visibility='hidden'])");
  const ends = async (panel: string) => {
    const core = painted(panel).last();
    return Promise.all(
      ["x1", "x2", "y1", "y2"].map((a) => core.getAttribute(a)),
    );
  };
  const readGraph = async () => {
    const g = await shown(page, "plot-cutline");
    await page.mouse.move(g.x + g.width * 0.6, g.y + 20);
  };

  await commitCut(page, "20");
  await drawnAt(page, "y = 20");
  await readGraph();
  for (const panel of ["mask", "aerial"]) {
    await expect(painted(panel)).toHaveCount(2);
    const [x1, x2, y1, y2] = await ends(panel);
    expect(x1).toBe(x2);
    expect(y1).not.toBe(y2);
  }
  // 선에서 떨어진 곳에서는 두 선이 다 있다.
  const h = await shown(page, "plot-aerial");
  await page.mouse.move(h.x + h.width / 2, h.y + h.height * 0.2);
  for (const panel of ["mask", "aerial"]) {
    await expect(painted(panel)).toHaveCount(4);
  }

  await page.getByTestId("cutline-vertical").click();
  await drawnAt(page, "x = 0");
  await readGraph();
  for (const panel of ["mask", "aerial"]) {
    await expect(painted(panel)).toHaveCount(2);
    const [x1, x2, y1, y2] = await ends(panel);
    expect(y1).toBe(y2);
    expect(x1).not.toBe(x2);
  }
});
