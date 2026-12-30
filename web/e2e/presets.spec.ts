import { readFileSync } from "node:fs";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { ko } from "../src/i18n/ko";
import { openAnalysis } from "./open";

// 프리셋 5종과 마스크 패널의 e2e(PHYS-02, 성공 기준 1과 2). 값을 확정한 뒤에는 통계 글자가
// 바뀔 때까지 기다린다(고정 sleep 없음).

const PRESETS = [
  "dense_ls",
  "iso_line",
  "line_end",
  "contact_array",
  "l_shape",
] as const;
type PresetId = (typeof PRESETS)[number];

// D-20: 프리셋마다 의미 있는 컨트롤만 있다. 비주기 프리셋에는 피치가 없다.
const CONTROLS: Record<
  PresetId,
  { pitch: boolean; cd: boolean; gap: boolean }
> = {
  dense_ls: { pitch: true, cd: true, gap: false },
  iso_line: { pitch: false, cd: true, gap: false },
  line_end: { pitch: false, cd: true, gap: true },
  contact_array: { pitch: true, cd: true, gap: false },
  l_shape: { pitch: false, cd: true, gap: false },
};

const STAT_IDS = ["stat-min", "stat-max", "stat-center"] as const;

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
  // (9) 모든 검사가 끝난 뒤 콘솔에 error가 없다.
  expect(consoleErrors).toEqual([]);
});

async function stats(page: Page): Promise<string> {
  const texts = await Promise.all(
    STAT_IDS.map(async (id) => (await page.getByTestId(id).innerText()).trim()),
  );
  return texts.join("|");
}

async function commit(page: Page, field: "pitch" | "cd" | "gap", text: string) {
  const input = page.getByTestId(`control-${field}-input`);
  await input.fill(text);
  await input.press("Enter");
}

/** 프리셋을 고르고, 새 프리셋의 결과가 통계에 나타날 때까지 기다린다. */
async function selectPreset(page: Page, id: PresetId) {
  const before = await stats(page);
  await page.getByTestId(`preset-radio-${id}`).click();
  await expect(page.getByTestId(`preset-radio-${id}`)).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await expect.poll(() => stats(page)).not.toBe(before);
}

async function distinctColors(canvas: Locator): Promise<number> {
  return canvas.evaluate((el) => {
    const c = el as HTMLCanvasElement;
    const ctx = c.getContext("2d");
    if (!ctx) return 0;
    const { data } = ctx.getImageData(0, 0, c.width, c.height);
    const seen = new Set<number>();
    for (let i = 0; i < data.length; i += 4) {
      seen.add(
        (data[i] << 24) |
          (data[i + 1] << 16) |
          (data[i + 2] << 8) |
          data[i + 3],
      );
      if (seen.size >= 2) break;
    }
    return seen.size;
  });
}

const canvasOf = (page: Page, plot: "plot-mask" | "plot-aerial") =>
  page.getByTestId(plot).locator("canvas").first();

for (const id of PRESETS) {
  test(`${id}: 선택, 톤, 두 플롯, CD 61, 컨트롤 구성`, async ({ page }) => {
    if (id !== "dense_ls") await selectPreset(page, id);

    // (1) 선택 상태이고 톤 문구가 보인다. 5개 라디오가 모두 있다.
    await expect(page.getByTestId(`preset-radio-${id}`)).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await expect(page.getByTestId(`preset-tone-${id}`)).toBeVisible();
    for (const other of PRESETS) {
      await expect(page.getByTestId(`preset-radio-${other}`)).toHaveCount(1);
    }

    // (2) 마스크와 aerial canvas가 모두 색을 두 가지 이상 가진다.
    for (const plot of ["plot-mask", "plot-aerial"] as const) {
      await expect(canvasOf(page, plot)).toBeVisible();
      expect(
        await distinctColors(canvasOf(page, plot)),
        plot,
      ).toBeGreaterThanOrEqual(2);
    }

    // (4) 컨트롤 구성이 D-20과 같다.
    const want = CONTROLS[id];
    for (const field of ["pitch", "cd", "gap"] as const) {
      await expect(
        page.getByTestId(`control-${field}-input`),
        `${id} ${field}`,
      ).toHaveCount(want[field] ? 1 : 0);
    }

    // (3) CD 입력은 60이고 61로 확정하면 통계 글자가 바뀐다.
    await expect(page.getByTestId("control-cd-input")).toHaveValue("60");
    const before = await stats(page);
    await commit(page, "cd", "61");
    await expect.poll(() => stats(page)).not.toBe(before);
    await expect(page.getByTestId("control-cd-input")).toHaveValue("61");
  });
}

test("(5) 마스크 톤이 글자로 보인다: 콘택 어레이는 어두운 바탕, 밀집 L/S는 밝은 바탕", async ({
  page,
}) => {
  await expect(page.getByTestId("mask-tone")).toContainText("밝은 바탕");
  await expect(page.getByTestId("preset-tone-dense_ls")).toContainText(
    "밝은 바탕",
  );
  await selectPreset(page, "contact_array");
  await expect(page.getByTestId("mask-tone")).toContainText("어두운 바탕");
  await expect(page.getByTestId("preset-tone-contact_array")).toContainText(
    "어두운 바탕",
  );
  // 톤을 바꾸는 스위치는 없다.
  await expect(page.getByRole("switch")).toHaveCount(0);
});

test("(6) 마스크 플롯과 aerial 플롯은 같은 크기로 나란히 놓인다", async ({
  page,
}) => {
  const mask = await page.getByTestId("plot-mask").boundingBox();
  const aerial = await page.getByTestId("plot-aerial").boundingBox();
  expect(mask).not.toBeNull();
  expect(aerial).not.toBeNull();
  if (!mask || !aerial) return;
  expect(mask.width).toBeCloseTo(aerial.width, 1);
  expect(mask.height).toBeCloseTo(aerial.height, 1);
  // 왼쪽이 마스크, 오른쪽이 aerial이고 같은 높이에서 시작한다.
  expect(mask.x).toBeLessThan(aerial.x);
  expect(mask.y).toBeCloseTo(aerial.y, 1);
});

test("(7) 라인 엔드에서 팁 간격을 101로 바꾸면 통계가 바뀐다", async ({
  page,
}) => {
  await selectPreset(page, "line_end");
  await expect(page.getByTestId("control-gap-input")).toHaveValue("100");
  const before = await stats(page);
  await commit(page, "gap", "101");
  await expect.poll(() => stats(page)).not.toBe(before);
});

test("(8) 프리셋을 바꾸면 치수가 새 프리셋의 기본값으로 돌아간다", async ({
  page,
}) => {
  await commit(page, "pitch", "90");
  await commit(page, "cd", "40");
  await expect(page.getByTestId("control-pitch-input")).toHaveValue("90");
  await expect(page.getByTestId("control-cd-input")).toHaveValue("40");

  await selectPreset(page, "iso_line");
  await expect(page.getByTestId("control-cd-input")).toHaveValue("60");
  await expect(page.getByTestId("control-pitch-input")).toHaveCount(0);

  await selectPreset(page, "dense_ls");
  await expect(page.getByTestId("control-pitch-input")).toHaveValue("120");
  await expect(page.getByTestId("control-cd-input")).toHaveValue("60");
});

test("프리셋마다 고정 치수 줄이 카탈로그의 숫자로 나온다", async ({ page }) => {
  const fixed = page.getByTestId("fixed-dims-text");
  await expect(fixed).toContainText("계산 타일 끝까지");
  await selectPreset(page, "line_end");
  await expect(fixed).toContainText("라인 길이 1500 nm");
  await selectPreset(page, "contact_array");
  await expect(fixed).toContainText("정사각형");
  await selectPreset(page, "l_shape");
  await expect(fixed).toContainText("세로 팔 500 nm");
  await expect(fixed).toContainText("가로 팔 250 nm");
});

test("거부된 값에서는 마스크 패널도 흐려지고 같은 배지가 붙는다", async ({
  page,
}) => {
  await commit(page, "cd", "120");
  await expect(page.getByTestId("badge-not-computed")).toBeVisible();
  await expect(page.getByTestId("badge-not-computed-mask")).toBeVisible();
  await expect(canvasOf(page, "plot-mask")).toHaveCSS("opacity", "0.4");
  await commit(page, "cd", "60");
  await expect(page.getByTestId("badge-not-computed-mask")).toHaveCount(0);
  await expect(canvasOf(page, "plot-mask")).toHaveCSS("opacity", "1");
});

test("계산되지 않은 채 패턴을 바꿔도 톤과 고정 치수는 그려진 마스크의 것이다", async ({
  page,
}) => {
  // 안쪽 시그마가 바깥쪽보다 크면 어느 패턴에서도 계산되지 않는다.
  const sigma = page.getByTestId("control-sigma_in-input");
  await sigma.fill("0.95");
  await sigma.press("Enter");
  await expect(page.getByTestId("badge-not-computed-mask")).toBeVisible();
  await page.getByTestId("preset-radio-contact_array").click();
  await expect(page.getByTestId("preset-radio-contact_array")).toBeChecked();
  const tone = page.getByTestId("mask-tone");
  const fixed = page.getByTestId("fixed-dims-text");
  await expect(tone).toContainText("밝은 바탕");
  await expect(fixed).toContainText("계산 타일 끝까지");
  await expect(page.getByTestId("rail-mask")).toContainText(
    ko["preset.dense_ls.name"],
  );
  // 값을 고치면 그림과 함께 바뀐다.
  await sigma.fill("0.7");
  await sigma.press("Enter");
  await expect(tone).toContainText("어두운 바탕");
  await expect(fixed).toContainText("정사각형");
});

test("화면 배율이 바뀌면 크기가 그대로여도 히트맵을 새 배율로 다시 그린다", async ({
  page,
}) => {
  // 배율 에뮬레이션은 devicePixelRatio와 matches만 바꾸고 change를 보내지 않는다. 진짜 브라우저가
  // 보내는 그 이벤트를 앱이 걸어 둔 조건에 대신 보낸다.
  await page.addInitScript(() => {
    const original = window.matchMedia.bind(window);
    const lists: MediaQueryList[] = [];
    window.matchMedia = (query) => {
      const list = original(query);
      lists.push(list);
      return list;
    };
    (window as unknown as { __scaleChanged: () => void }).__scaleChanged =
      () => {
        for (const list of [...lists]) {
          if (list.media.startsWith("(resolution") && !list.matches) {
            list.dispatchEvent(new Event("change"));
          }
        }
      };
  });
  await page.reload();
  await expect(page.getByTestId("stat-center")).toHaveText(/\d\.\d{4}/);
  const canvas = canvasOf(page, "plot-aerial");
  const ratio = () =>
    canvas.evaluate((c) => {
      const el = c as HTMLCanvasElement;
      return el.width / el.clientWidth;
    });
  expect(await ratio()).toBeCloseTo(1, 1);
  const size = page.viewportSize();
  if (!size) throw new Error("창 크기를 모른다");
  const cdp = await page.context().newCDPSession(page);
  // 두 번 바꿔, 한 번 바뀐 뒤에도 계속 따라오는지 본다.
  for (const scale of [2, 1.5]) {
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      ...size,
      deviceScaleFactor: scale,
      mobile: false,
    });
    await expect
      .poll(() => page.evaluate(() => window.devicePixelRatio))
      .toBe(scale);
    await page.evaluate(() =>
      (window as unknown as { __scaleChanged: () => void }).__scaleChanged(),
    );
    await expect.poll(ratio).toBeCloseTo(scale, 1);
  }
});

/** 코어가 보장하는 가운데 영역의 반폭(C-10). 화면의 문장이 이 값과 어긋나면 안 된다. */
const VERIFIED_HALF_NM = Number(
  /ISOLATED_HALF_WINDOW_NM: f64 = ([\d.]+);/.exec(
    readFileSync(
      new URL("../../crates/litho-core/src/grid.rs", import.meta.url),
      "utf8",
    ),
  )?.[1],
);
const ISOLATED: PresetId[] = ["iso_line", "line_end", "l_shape"];

test("고립 패턴을 계산 타일 전체로 보면 검증한 범위를 말한다", async ({
  page,
}) => {
  const sentence = ko["view.caption.verified"]({
    half: String(VERIFIED_HALF_NM),
  });
  const caption = page.getByTestId("verified-caption");
  for (const id of PRESETS) {
    if (id !== "dense_ls") await selectPreset(page, id);
    await page.getByTestId("view-roi").click();
    await expect(caption, `${id} roi`).toHaveCount(0);
    await page.getByTestId("view-full").click();
    if (ISOLATED.includes(id)) {
      await expect(caption, id).toHaveText(sentence);
      await expect(caption, id).toBeVisible();
    } else {
      await expect(caption, id).toHaveCount(0);
    }
  }
});

test("검증 범위의 문장은 1280 x 720의 배치를 밀지 않고 좁은 화면에서 넘치지 않는다", async ({
  page,
}) => {
  await selectPreset(page, "line_end");
  const top = async () =>
    (await page.getByTestId("plot-mask").boundingBox())?.y;
  const roi = await top();
  await page.getByTestId("view-full").click();
  await expect(page.getByTestId("verified-caption")).toBeVisible();
  expect(await top()).toBe(roi);
  // 계산되지 않음의 "마지막 유효 결과"까지 붙어 글자가 가장 길 때도 같다.
  const gap = page.getByTestId("control-gap-input");
  await gap.fill("1");
  await gap.press("Enter");
  await expect(page.getByTestId("tile-caption-stale")).toBeVisible();
  await expect(page.getByTestId("verified-caption")).toBeVisible();
  expect(await top()).toBe(roi);

  for (const size of [
    { width: 360, height: 800 },
    { width: 640, height: 360 },
  ]) {
    await page.setViewportSize(size);
    const box = await page.getByTestId("verified-caption").boundingBox();
    const at = `${size.width} x ${size.height}`;
    expect(box, at).not.toBeNull();
    expect((box?.x ?? 0) + (box?.width ?? 0), at).toBeLessThanOrEqual(
      size.width,
    );
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      ),
      at,
    ).toBeLessThanOrEqual(0);
  }
});
