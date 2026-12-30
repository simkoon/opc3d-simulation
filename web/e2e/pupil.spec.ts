import { expect, type Page, test } from "@playwright/test";
import { ko } from "../src/i18n/ko";
import { openAnalysis } from "./open";

// 퓨필 뷰의 e2e(IMG-05, IMG-01, IMG-02, D-24). 값을 바꾼 뒤에는 화면의 글자나 속성이 바뀔 때까지
// 기다린다(고정 sleep 없음). 통과 비율의 정확도는 코어의 orders 테스트가 닫힌 식으로 본다.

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

const order = (page: Page, m: number, n = 0) =>
  page.getByTestId(`pupil-order-${m}-${n}`);
const allOrders = (page: Page) => page.locator("[data-testid^='pupil-order-']");
const lines = (page: Page) => page.getByTestId("pupil-orders");
const view = (page: Page) => page.getByTestId("pupil-view");
const naRadius = async (page: Page) =>
  Number(await page.getByTestId("pupil-na-circle").getAttribute("r"));

async function commit(page: Page, field: string, value: string) {
  const input = page.getByTestId(`control-${field}-input`);
  await input.fill(value);
  await input.press("Enter");
}

async function statTexts(page: Page): Promise<string[]> {
  return Promise.all(
    ["stat-min", "stat-max", "stat-center"].map(async (id) =>
      (await page.getByTestId(id).innerText()).trim(),
    ),
  );
}

test("(1) 밀집 L/S: ±1차는 일부만 통과하고 그림과 글자로 읽는다", async ({
  page,
}) => {
  await expect(order(page, 0)).toHaveAttribute("data-pass", "full");
  await expect(order(page, 1)).toHaveAttribute("data-pass", "partial");
  await expect(order(page, -1)).toHaveAttribute("data-pass", "partial");
  // 선폭이 피치의 절반이면 2차는 없다. 3차(λf = 4.8)는 코어가 적는 범위(3.3) 밖이다.
  await expect(order(page, 2)).toHaveCount(0);
  await expect(allOrders(page)).toHaveCount(3);
  await expect(lines(page)).toHaveText(/^0차 100% 통과 · ±1차 31\.\d% 통과$/);
  await expect(view(page)).toContainText("+1차");
  await expect(view(page)).toContainText("\u22121차");
  await expect(view(page)).toContainText("NA 1.35");

  const picture = view(page).getByRole("img");
  await expect(picture).toHaveAccessibleName("퓨필 뷰. 조명 환형, NA 1.35.");
  await expect(picture).toHaveAccessibleDescription(
    new RegExp(`31\\.\\d% 통과.*${ko["pupil.caption"].slice(0, 10)}`),
  );
  await expect(page.locator("#pupil-title")).toHaveText(
    ko["panel.pupil.title"],
  );
  await expect(page.getByText(ko["panel.pupil.subtitle"])).toBeVisible();
  expect((await view(page).boundingBox())?.height).toBe(196);
  await expect(view(page).locator("[tabindex]")).toHaveCount(0);
  await expect(page.locator("table")).toHaveCount(0);
});

test("(2) 피치 70은 0차만 통과해 그 이유가 글로 나오고 80이면 사라진다", async ({
  page,
}) => {
  await commit(page, "cd", "35");
  await commit(page, "pitch", "70");
  await expect(lines(page)).toHaveText(ko["pupil.only_zero"]);
  await expect(order(page, 0)).toHaveAttribute("data-pass", "full");
  await expect(order(page, 1)).toHaveAttribute("data-pass", "blocked");
  const count = await allOrders(page).count();
  expect(count).toBeGreaterThan(2);
  await expect(
    page.locator("[data-testid^='pupil-order-'][data-pass='blocked']"),
  ).toHaveCount(count - 1);

  await commit(page, "pitch", "80");
  await expect(order(page, 1)).toHaveAttribute("data-pass", "partial");
  await expect(lines(page)).not.toContainText(ko["pupil.only_zero"]);
  await expect(lines(page)).toContainText(/±1차 4\.\d% 통과/);
});

test("(3) 조명 형태를 바꾸면 광원 모양과 통계가 바뀐다", async ({ page }) => {
  const sources = view(page).getByTestId("pupil-source");
  await expect(sources).toHaveCount(1);
  let before = await statTexts(page);
  const shapes: [string, number][] = [
    ["conventional", 1],
    ["annular", 1],
    ["dipole", 2],
    ["quadrupole", 4],
  ];
  for (const [group, count] of shapes) {
    const shape = await view(page).innerHTML();
    await page.getByTestId(`illum-${group}`).click();
    await expect.poll(() => statTexts(page)).not.toEqual(before);
    await expect(sources).toHaveCount(count);
    await expect.poll(() => view(page).innerHTML()).not.toBe(shape);
    before = await statTexts(page);
  }
});

test("(4) 반복되지 않는 세 패턴은 차수 없이 이어진 스펙트럼을 보인다", async ({
  page,
}) => {
  for (const preset of ["iso_line", "line_end", "l_shape"]) {
    await page.getByTestId(`preset-radio-${preset}`).click();
    await expect(lines(page)).toHaveText(ko["pupil.continuous"]);
    await expect(allOrders(page)).toHaveCount(0);
    await expect(
      page.getByText(ko["panel.pupil.subtitle_continuous"]),
    ).toBeVisible();
    await expect(page.getByText(ko["pupil.caption_continuous"])).toBeVisible();
    await expect(view(page)).toContainText(ko["pupil.background"]);
    await expect(view(page)).not.toContainText("1차");
    await expect(view(page).getByTestId("pupil-source")).toHaveCount(1);
    // 고립 라인은 빛이 가로축에만 있어 12px 띠 한 줄이다.
    const canvas = view(page).locator("canvas");
    const rows = preset === "iso_line" ? "1" : "197";
    await expect(canvas).toHaveAttribute("height", rows);
    expect((await canvas.boundingBox())?.height).toBe(
      preset === "iso_line" ? 12 : 197,
    );
    const lit = await canvas.evaluate((el) => {
      const c = el as HTMLCanvasElement;
      const data = c.getContext("2d")?.getImageData(0, 0, c.width, c.height);
      return data?.data.filter((v, i) => i % 4 === 3 && v > 0).length ?? 0;
    });
    expect(lit, preset).toBeGreaterThan(100);
  }
});

test("(5) 파장과 굴절률은 고정 상수로 늘 보이고 입력이 아니다", async ({
  page,
}) => {
  const constants = page.getByTestId("pupil-constants");
  await expect(constants).toContainText("193");
  await expect(constants).toContainText("1.44");
  await expect(constants.locator("input")).toHaveCount(0);
  await page.getByTestId("preset-radio-l_shape").click();
  await expect(constants).toContainText("193");
  await expect(constants).toContainText("1.44");
});

test("(6) NA를 낮추면 원은 작아지고 차수의 자리는 그대로다", async ({
  page,
}) => {
  expect(await naRadius(page)).toBeCloseTo(1.35 * 48, 6);
  const at = await order(page, 1).getAttribute("transform");
  await commit(page, "na", "0.6");
  await expect.poll(() => naRadius(page)).toBeCloseTo(0.6 * 48, 6);
  await expect(order(page, 1)).toHaveAttribute("transform", at ?? "");
  await expect(order(page, 1)).toHaveAttribute("data-pass", "blocked");
  await expect(lines(page)).toHaveText(ko["pupil.only_zero"]);
});

test("(7) 계산되지 않으면 그림이 흐려지고, 도즈는 그림을 바꾸지 않는다", async ({
  page,
}) => {
  await expect(view(page)).toHaveCSS("opacity", "1");
  const drawn = await view(page).innerHTML();
  const hint = await page.getByTestId("threshold-explain").innerText();
  await commit(page, "dose", "1.2");
  await expect(page.getByTestId("threshold-explain")).not.toHaveText(hint);
  expect(await view(page).innerHTML()).toBe(drawn);

  await commit(page, "cd", "200");
  await expect(page.getByTestId("badge-not-computed")).toBeVisible();
  await expect(view(page)).toHaveCSS("opacity", "0.4");
  // 흐려진 그림은 마지막 유효 결과의 것 그대로다.
  await expect(order(page, 1)).toHaveAttribute("data-pass", "partial");
});

test("(8) 콘택은 두 방향의 차수를 따로 읽고, 촘촘하면 점을 묶어 그린다", async ({
  page,
}) => {
  await page.getByTestId("preset-radio-contact_array").click();
  await expect(order(page, 0, 1)).toBeAttached();
  await expect(lines(page)).toContainText(/\(±1, 0\)차 [\d.]+% 통과/);
  await expect(lines(page)).toContainText(/\(0, ±1\)차 [\d.]+% 통과/);
  await expect(lines(page)).toContainText(/\(±1, ±1\)차 [\d.]+% 통과/);

  await commit(page, "pitch", "1000");
  // 간격이 12px보다 좁으면 상태마다 path 하나다. 차수마다의 요소가 없다.
  await expect(allOrders(page)).toHaveCount(0);
  await expect(view(page).locator("[data-dots]")).toHaveCount(3);
  // λf = 0.193만큼 옮긴 환형 광원은 대부분 렌즈에 든다.
  await expect(lines(page)).toContainText(/\(±1, 0\)차 9\d\.\d% 통과/);
});

const image = (page: Page, m: number, n = 0) =>
  page.getByTestId(`pupil-image-${m}-${n}`);
const images = (page: Page) => page.locator("[data-testid^='pupil-image-']");
const caption = (page: Page) => page.locator("#pupil-caption");

test("(9) 라인은 겹쳐도 ±1차의 상을 그려 통과 비율이 어디서 오는지 보인다", async ({
  page,
}) => {
  // 처음 화면: 0차와 ±1차의 상. 겹친 윤곽은 0차의 것이 맨 위다.
  await expect(images(page)).toHaveCount(3);
  for (const m of [-1, 1]) await expect(image(page, m)).toBeAttached();
  const outlines = view(page).locator("[data-testid^='pupil-outline-']");
  await expect(outlines).toHaveCount(3);
  await expect(outlines.last()).toHaveAttribute(
    "data-testid",
    "pupil-outline-0-0",
  );
  await expect(outlines.last().locator(".stroke-ink").first()).toBeAttached();
  await expect(caption(page)).toHaveText(ko["pupil.caption"]);
  const panel = page.locator("#pupil-panel");
  const height = (await panel.boundingBox())?.height;

  // 콘택은 겹치면 0차에만 그린다. 점이 원 밖인 차수도 일부가 들어온다는 말로 바뀐다.
  await page.getByTestId("preset-radio-contact_array").click();
  await expect(order(page, 0, 1)).toBeAttached();
  await expect(images(page)).toHaveCount(1);
  await expect(outlines).toHaveCount(0);
  await expect(caption(page)).toHaveText(ko["pupil.caption_undrawn"]);
  expect((await panel.boundingBox())?.height).toBe(height);

  // 차수가 촘촘한(32px 미만) 라인도 0차에만 그린다.
  await page.getByTestId("preset-radio-dense_ls").click();
  await expect(images(page)).toHaveCount(3);
  await commit(page, "cd", "200");
  await commit(page, "pitch", "400");
  await expect(images(page)).toHaveCount(1);
  await expect(caption(page)).toHaveText(ko["pupil.caption_undrawn"]);
  expect((await panel.boundingBox())?.height).toBe(height);
});

/** NA 원의 선에 걸린 차수 이름. 글자 상자는 브라우저가 잰 것이다. */
const namesOnCircle = (page: Page) =>
  view(page).evaluate((root) => {
    const circle = root.querySelector('[data-testid="pupil-na-circle"]');
    const cx = Number(circle?.getAttribute("cx"));
    const cy = Number(circle?.getAttribute("cy"));
    const r = Number(circle?.getAttribute("r"));
    const names = root.querySelectorAll<SVGTextElement>(
      '[data-testid^="pupil-name-"]',
    );
    const bad: string[] = [];
    for (const name of names) {
      const b = name.getBBox();
      const near = Math.hypot(
        Math.max(b.x - cx, 0, cx - b.x - b.width),
        Math.max(b.y - cy, 0, cy - b.y - b.height),
      );
      const far = Math.hypot(
        Math.max(cx - b.x, b.x + b.width - cx),
        Math.max(cy - b.y, b.y + b.height - cy),
      );
      // 원의 선은 2px이라 반지름 양쪽 1px이다.
      if (near < r + 1 && far > r - 1) bad.push(name.dataset.testid ?? "");
    }
    return { count: names.length, bad };
  });

test("(10) 차수 이름은 라인과 콘택의 어느 피치에서도 NA 원에 걸리지 않는다", async ({
  page,
}) => {
  for (const preset of ["dense_ls", "contact_array"] as const) {
    await page.getByTestId(`preset-radio-${preset}`).click();
    // 새 프리셋의 결과가 그려진 다음에 치수를 넣는다.
    await expect(page.getByTestId("rail-mask")).toContainText(
      ko[`preset.${preset}.name`],
    );
    for (const pitch of [80, 100, 120, 150, 200, 260]) {
      await commit(page, "cd", String(pitch / 2));
      await commit(page, "pitch", String(pitch));
      await expect(page.getByTestId("rail-mask")).toContainText(
        `피치 ${pitch}, CD ${pitch / 2}`,
      );
      const { count, bad } = await namesOnCircle(page);
      expect(count, `${preset} ${pitch}`).toBeGreaterThanOrEqual(3);
      expect(bad, `${preset} ${pitch}`).toEqual([]);
    }
  }
});

// 얇은 광원이 화면에 남는지는 DOM이 아니라 찍힌 픽셀로 본다. 여기의 반지름과 각도는 주소에 적은
// 광학 값에서 직접 낸다(그림의 배율은 방향 사인 1당 48px이고 원점은 (158.5, 98.5)다).

const UNIT_PX = 48;
const CENTRE = { x: 158.5, y: 98.5 };
/** 고리 모양인 다섯 형태의 극의 축(도). 환형은 끊긴 곳이 없다. */
const RING_SHAPES = {
  annular: null,
  dipole_x: [0, 180],
  dipole_y: [90, 270],
  cquad: [0, 90, 180, 270],
  quasar: [45, 135, 225, 315],
} as const;
type RingShape = keyof typeof RING_SHAPES;
const PATTERNS = [
  "dense_ls",
  "contact_array",
  "iso_line",
  "line_end",
  "l_shape",
] as const;
const POLE_DEG = 35;

interface Source {
  preset: (typeof PATTERNS)[number];
  shape: RingShape;
  na: number;
  sin: number;
  sout: number;
  pole?: number;
}

/** 광원 조각이 덮는 각도. `gaps`는 극 사이의 가운데다. */
function angles(shape: RingShape, pole: number) {
  const axes = RING_SHAPES[shape];
  if (!axes) {
    return { lit: Array.from({ length: 72 }, (_, i) => 5 * i), gaps: [] };
  }
  const half = pole / 2 - 2;
  const lit = axes.flatMap((axis) =>
    Array.from({ length: 11 }, (_, i) => axis - half + (i * half) / 5),
  );
  const step = 360 / axes.length;
  return { lit, gaps: axes.map((axis) => axis + step / 2) };
}

/**
 * 퓨필 그림을 찍어 accent 픽셀을 센다. 그려진 광원의 상마다 고리의 가운데 반지름을 따라가며 그 각도의
 * 1px 안에 accent 픽셀이 있는지 본다. 원 안의 점만 센다.
 */
async function measureSource(page: Page, source: Source) {
  const { preset, shape, na, sin, sout, pole = POLE_DEG } = source;
  const query = new URLSearchParams({
    p: preset,
    src: shape,
    sin: String(sin),
    sout: String(sout),
    na: String(na),
  });
  if (RING_SHAPES[shape]) query.set("pole", String(pole));
  await openAnalysis(page, `./?${query}`);
  await expect(page.getByTestId("rail-aerial")).toContainText(/\d\.\d{4}/);
  await expect(view(page).getByTestId("pupil-source").first()).toBeAttached();

  const centres = await view(page).evaluate((root, origin) => {
    const moved = [...root.querySelectorAll('[data-testid^="pupil-image-"]')];
    if (moved.length === 0) return [origin];
    return moved.map((g) => {
      const [, x, y] = /translate\(([^,]+),([^)]+)\)/.exec(
        g.getAttribute("transform") ?? "",
      ) as RegExpExecArray;
      return { x: Number(x), y: Number(y) };
    });
  }, CENTRE);

  await view(page).scrollIntoViewIfNeeded();
  const box = await view(page).boundingBox();
  if (!box) throw new Error("퓨필 그림의 위치를 알 수 없다");
  const clip = {
    x: Math.floor(box.x),
    y: Math.floor(box.y),
    width: Math.ceil(box.width),
    height: Math.ceil(box.height),
  };
  const shot = await page.screenshot({ clip });

  const { lit, gaps } = angles(shape, pole);
  return page.evaluate(
    async ({ png, offset, centres, radius, limit, lit, gaps, centre }) => {
      const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
      const bitmap = await createImageBitmap(
        new Blob([bytes], { type: "image/png" }),
      );
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const ctx = canvas.getContext("2d") as OffscreenCanvasRenderingContext2D;
      ctx.drawImage(bitmap, 0, 0);
      const { data, width, height } = ctx.getImageData(
        0,
        0,
        bitmap.width,
        bitmap.height,
      );
      // accent(#a78bfa)가 반 넘게 덮은 픽셀. 이 그림의 다른 색은 파랑과 초록의 차가 작다.
      const accent = (x: number, y: number) => {
        if (x < 0 || y < 0 || x >= width || y >= height) return false;
        const i = 4 * (y * width + x);
        return data[i + 2] >= 130 && data[i + 2] - data[i + 1] >= 58;
      };
      // (px, py)는 그림의 좌표다. 1px 안의 픽셀 가운데를 본다.
      const near = (px: number, py: number) => {
        const x = Math.floor(px + offset.x);
        const y = Math.floor(py + offset.y);
        return [-1, 0, 1].some((dx) =>
          [-1, 0, 1].some((dy) => accent(x + dx, y + dy)),
        );
      };
      const fraction = (list: number[], only?: number) => {
        let seen = 0;
        let kept = 0;
        for (const [k, c] of centres.entries()) {
          if (only !== undefined && k !== only) continue;
          for (const deg of list) {
            const rad = (deg * Math.PI) / 180;
            const x = c.x + radius * Math.cos(rad);
            const y = c.y - radius * Math.sin(rad);
            const inCircle =
              Math.hypot(x - centre.x, y - centre.y) <= limit - 2.5;
            if (!inCircle || x < 0 || y < 0 || x > 317 || y > 196) continue;
            kept += 1;
            if (near(x, y)) seen += 1;
          }
        }
        return { kept, share: kept === 0 ? 1 : seen / kept };
      };
      let pixels = 0;
      let outside = 0;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          if (!accent(x, y)) continue;
          pixels += 1;
          const far = Math.hypot(
            x + 0.5 - offset.x - centre.x,
            y + 0.5 - offset.y - centre.y,
          );
          if (far > limit + 2) outside += 1;
        }
      }
      // 0차의 상은 원점에 있는 것이다.
      const zero = centres.findIndex(
        (c) => Math.hypot(c.x - centre.x, c.y - centre.y) < 0.01,
      );
      return {
        pixels,
        outside,
        all: fraction(lit),
        zero: fraction(lit, zero),
        between: fraction(gaps, zero),
      };
    },
    {
      png: shot.toString("base64"),
      offset: { x: box.x - clip.x, y: box.y - clip.y },
      centres,
      radius: ((sin + sout) / 2) * na * UNIT_PX,
      limit: na * UNIT_PX,
      lit,
      gaps,
      centre: CENTRE,
    },
  );
}

for (const shape of Object.keys(RING_SHAPES) as RingShape[]) {
  for (const na of [0.6, 1.35]) {
    test(`(11) 가장 얇은 ${shape} 광원이 NA ${na}의 다섯 패턴에서 화면에 남는다`, async ({
      page,
    }) => {
      for (const preset of PATTERNS) {
        const m = await measureSource(page, {
          preset,
          shape,
          na,
          sin: 0.89,
          sout: 0.9,
        });
        const at = `${preset} ${JSON.stringify(m)}`;
        // 0차의 상은 늘 원 안에 있다. 그 고리나 극을 따라 색이 이어져야 모양을 알아볼 수 있다.
        // 0.6은 고리를 가로지르는 차수의 점과 "바탕을 지난 빛" 글자가 가리는 만큼을 뺀 것이다.
        expect.soft(m.zero.kept, at).toBeGreaterThan(20);
        expect.soft(m.zero.share, at).toBeGreaterThanOrEqual(0.6);
        expect.soft(m.all.share, at).toBeGreaterThanOrEqual(0.6);
        // 원 밖의 상은 채우지 않는다.
        expect.soft(m.outside, at).toBe(0);
        // 극 사이는 비어 있다. 겹친 밀집 L/S에서는 ±1차의 상이 그 자리를 지난다.
        if (RING_SHAPES[shape] && preset !== "dense_ls") {
          expect.soft(m.between.share, at).toBe(0);
        }
      }
    });
  }
}

test("(12) 시그마의 양 끝과 가장 좁은 극도 화면에 남는다", async ({ page }) => {
  const cases: Source[] = [];
  for (const preset of ["dense_ls", "line_end"] as const) {
    for (const [sin, sout] of [
      [0.3, 0.31],
      [0.9, 0.91],
    ]) {
      cases.push({ preset, shape: "annular", na: 0.6, sin, sout });
    }
    // 반지름 8.6px에 15도인 쐐기다. 가운데 반지름의 호가 1.1px이다.
    for (const shape of ["dipole_x", "quasar"] as const) {
      cases.push({ preset, shape, na: 0.6, sin: 0, sout: 0.3, pole: 15 });
    }
  }
  for (const c of cases) {
    const m = await measureSource(page, c);
    expect.soft(m.pixels, JSON.stringify(c)).toBeGreaterThan(0);
    expect.soft(m.outside, JSON.stringify(c)).toBe(0);
  }
});
