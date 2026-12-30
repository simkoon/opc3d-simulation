import { expect, type Page, test } from "@playwright/test";
import { ko } from "../src/i18n/ko";
import { openAnalysis } from "./open";

// 슬라이더를 끄는 동안의 e2e(APP-02, T-01-34). 결과가 따라오고, 워커에는 계산이 하나만 나가 있고,
// 손을 뗀 뒤의 값은 마지막으로 고른 값의 것이어야 한다. 느린 패턴은 끄는 동안 미리보기이고 놓으면
// 최종이다(P-02). 고정 sleep을 쓰지 않는다. 끄는 걸음은 화면 프레임에 맞춘다.
//
// 빠른 기계에서는 계산이 한 프레임보다 먼저 끝나 늦은 결과가 생기지 않는다. 그러면 "늦은 결과를
// 버리는" 규칙도 통과하므로, 계산 응답을 몇 프레임 늦게 앱에 넘겨 느린 패턴을 만든다.
const REPLY_DELAY_FRAMES = 3;

/** 페이지의 워커가 주고받은 메시지의 기록. */
interface Traffic {
  computes: number;
  results: number;
  fatals: number;
  /** 지금 응답을 기다리는 계산 수와 그 최댓값 */
  pending: number;
  maxPending: number;
  lastNa: number | null;
  lastPreset: string | null;
  /** 기록을 시작한 뒤 중심 강도 글자가 바뀔 때마다의 값과 그때의 기준점 문장 */
  drawn: { center: string; anchor: string }[];
  /** 50 ms를 넘은 메인 스레드 작업(ms) */
  longTasks: number[];
}

type Probed = Window & { __traffic: Traffic };

let consoleErrors: string[] = [];

test.beforeEach(async ({ page }) => {
  consoleErrors = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(String(err)));
  await page.addInitScript((delayFrames) => {
    const traffic: Traffic = {
      computes: 0,
      results: 0,
      fatals: 0,
      pending: 0,
      maxPending: 0,
      lastNa: null,
      lastPreset: null,
      drawn: [],
      longTasks: [],
    };
    (window as unknown as Probed).__traffic = traffic;
    const afterFrames = (n: number, run: () => void) => {
      if (n === 0) run();
      else requestAnimationFrame(() => afterFrames(n - 1, run));
    };
    window.Worker = class extends Worker {
      // 앱이 단 onmessage를 감싼다. 계산 응답만 늦게 넘기고, 넘기는 순간에 센다.
      set onmessage(handler: ((e: MessageEvent) => void) | null) {
        super.onmessage = handler
          ? (e: MessageEvent) => {
              if (e.data.type === "fatal") traffic.fatals += 1;
              if (e.data.type !== "result") {
                handler(e);
                return;
              }
              afterFrames(delayFrames, () => {
                traffic.results += 1;
                traffic.pending -= 1;
                if (e.data.result.ok) {
                  traffic.lastPreset = e.data.result.meta.preset;
                }
                handler(e);
              });
            }
          : null;
      }
      postMessage(message: unknown, options?: unknown) {
        const sent = message as {
          type: string;
          scenario?: { optics?: { na?: number } };
        };
        if (sent.type === "compute") {
          traffic.computes += 1;
          traffic.pending += 1;
          traffic.maxPending = Math.max(traffic.maxPending, traffic.pending);
          traffic.lastNa = sent.scenario?.optics?.na ?? null;
        }
        super.postMessage(message, options as StructuredSerializeOptions);
      }
    };
  }, REPLY_DELAY_FRAMES);
  await openAnalysis(page, "./");
  await expect(page.getByTestId("stat-center")).toHaveText(/\d\.\d{4}/);
  await selectPreset(page, "l_shape");
});

test.afterEach(() => {
  expect(consoleErrors).toEqual([]);
});

const traffic = (page: Page): Promise<Traffic> =>
  page.evaluate(() => (window as unknown as Probed).__traffic);

const center = (page: Page) => page.getByTestId("stat-center");

async function stats(page: Page): Promise<string> {
  const ids = ["stat-min", "stat-max", "stat-center"];
  const texts = await Promise.all(
    ids.map((id) => page.getByTestId(id).innerText()),
  );
  return texts.join("|");
}

/** 나가 있는 계산이 없을 때까지 기다린다. 클라이언트는 응답을 받자마자 다음 요청을 보낸다. */
async function settled(page: Page) {
  await expect.poll(async () => (await traffic(page)).pending).toBe(0);
}

async function selectPreset(
  page: Page,
  id: "l_shape" | "line_end" | "dense_ls",
) {
  const before = await page.getByTestId("stats-anchor").innerText();
  await page.getByTestId(`preset-radio-${id}`).click();
  await expect(page.getByTestId("stats-anchor")).not.toHaveText(before);
  await settled(page);
}

/** 중심 강도 글자의 변화와 긴 작업을 모으기 시작한다. */
async function record(page: Page) {
  await page.evaluate(() => {
    const t = (window as unknown as Probed).__traffic;
    const node = (id: string) => {
      const found = document.querySelector(`[data-testid="${id}"]`);
      if (!found) throw new Error(`${id}가 없다`);
      return found;
    };
    const center = node("stat-center");
    new MutationObserver(() => {
      const text = center.textContent ?? "";
      if (text === t.drawn.at(-1)?.center) return;
      t.drawn.push({
        center: text,
        anchor: node("stats-anchor").textContent ?? "",
      });
    }).observe(center, {
      characterData: true,
      childList: true,
      subtree: true,
    });
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) t.longTasks.push(e.duration);
    }).observe({ type: "longtask" });
  });
}

const nextFrame = (page: Page) =>
  page.evaluate(
    () => new Promise<void>((done) => requestAnimationFrame(() => done())),
  );

/**
 * NA 썸을 누른 채로 옮기는 손. 한 걸음은 슬라이더 폭의 2%이고 한 프레임에 한 걸음이다. 걸음이
 * 양수면 왼쪽(NA가 작아지는 쪽), 음수면 오른쪽이다.
 */
async function grabNa(page: Page) {
  const slider = page.getByTestId("control-na-slider");
  const thumb = slider.getByRole("slider");
  await thumb.scrollIntoViewIfNeeded();
  const track = await slider.boundingBox();
  const knob = await thumb.boundingBox();
  if (!track || !knob) throw new Error("NA 슬라이더의 위치를 읽지 못했다");
  let x = knob.x + knob.width / 2;
  const y = knob.y + knob.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  return async (steps: number) => {
    for (let i = 0; i < Math.abs(steps); i += 1) {
      x -= Math.sign(steps) * track.width * 0.02;
      await page.mouse.move(x, y);
      await nextFrame(page);
    }
  };
}

test("(1) L/T에서 NA를 끄는 동안 통계가 따라오고 계산은 하나만 나가 있으며 끝값이 입력한 값과 같다", async ({
  page,
}) => {
  const start = await traffic(page);
  await record(page);
  const drag = await grabNa(page);
  await drag(40);
  // 손을 떼기 전의 변화 수. 늦은 결과를 버리는 규칙이면 끄는 동안 바뀌지 않는다.
  const during = (await traffic(page)).drawn.length;
  await page.mouse.up();
  await settled(page);

  const after = await traffic(page);
  const longest = Math.round(Math.max(0, ...after.longTasks));
  // 기록만 한다. 통과 기준이 아니다.
  console.log(
    `끌기 40걸음: 계산 ${after.computes - start.computes}번, 끄는 동안 통계 변화 ${during}번, ` +
      `50 ms를 넘은 작업 ${after.longTasks.length}개, 가장 긴 작업 ${longest} ms`,
  );
  expect(during).toBeGreaterThanOrEqual(2);
  expect(after.maxPending).toBe(1);
  expect(after.results).toBe(after.computes);
  expect(after.fatals).toBe(0);
  await expect(chip(page)).toHaveAttribute("data-quality", "final");

  const input = page.getByTestId("control-na-input");
  const na = await input.inputValue();
  expect(Number(na)).toBeLessThan(1.35);
  expect(after.lastNa).toBeCloseTo(Number(na), 10);
  const dragged = await stats(page);

  // 같은 NA를 끌지 않고 숫자로 넣어 만든 결과와 비교한다.
  await page.getByTestId("optics-reset").click();
  await expect.poll(() => stats(page)).not.toBe(dragged);
  await settled(page);
  await input.fill(na);
  await input.press("Enter");
  await expect.poll(() => stats(page)).toBe(dragged);
});

test("(2) 끄는 도중 프리셋을 바꾸면 마지막 결과는 새 프리셋의 것이다", async ({
  page,
}) => {
  await record(page);
  const drag = await grabNa(page);
  await drag(10);
  // 포인터를 누른 채라 다른 요소는 DOM click으로 고른다. 이전 프리셋의 계산이 나가 있는 순간이다.
  const atSwitch = await page
    .getByTestId("preset-radio-dense_ls")
    .evaluate((el: HTMLElement) => {
      const t = (window as unknown as Probed).__traffic;
      const seen = { pending: t.pending, drawn: t.drawn.length };
      el.click();
      return seen;
    });
  expect(atSwitch.pending).toBe(1);
  await drag(10);
  await page.mouse.up();
  await settled(page);

  const anchor = ko["stats.anchor"]({ anchor: ko["preset.dense_ls.anchor"] });
  await expect(page.getByTestId("stats-anchor")).toHaveText(anchor);
  await expect(center(page)).toHaveText(/\d\.\d{4}/);
  const after = await traffic(page);
  expect(after.lastPreset).toBe("dense_ls");
  expect(after.maxPending).toBe(1);
  // 바꾼 뒤에 그려진 값은 모두 새 프리셋의 것이다. 이전 프리셋의 늦은 결과는 그려지지 않았다.
  const later = after.drawn.slice(atSwitch.drawn).map((d) => d.anchor);
  expect(later.length).toBeGreaterThan(0);
  expect(later.filter((text) => text !== anchor)).toEqual([]);
});

const chip = (page: Page) => page.getByTestId("result-status");

/** 상태 칩에 나타난 data-quality를 차례로 모으기 시작한다. */
async function recordQuality(page: Page): Promise<() => Promise<string[]>> {
  await chip(page).evaluate((el) => {
    const seen: string[] = [el.getAttribute("data-quality") ?? ""];
    (window as unknown as { __quality: string[] }).__quality = seen;
    new MutationObserver(() => {
      seen.push(el.getAttribute("data-quality") ?? "");
    }).observe(el, { attributes: true, attributeFilter: ["data-quality"] });
  });
  return () =>
    page.evaluate(
      () => (window as unknown as { __quality: string[] }).__quality,
    );
}

/** 칩, aerial 패널 제목, 통계 기준 줄의 자리. 상태가 바뀌어도 움직이지 않아야 한다. */
async function places(page: Page) {
  const box = async (locator: ReturnType<Page["getByTestId"]>) => {
    const b = await locator.boundingBox();
    if (!b) throw new Error("자리를 읽지 못했다");
    return [b.x, b.y, b.width, b.height].map(Math.round);
  };
  const title = page.getByRole("heading", { name: ko["panel.aerial.title"] });
  return {
    chip: await box(chip(page)),
    title: await box(title),
    conditions: (await box(page.getByTestId("conditions-panel")))[1],
  };
}

test("(3) L/T에서 NA를 끄는 동안은 미리보기이고 놓으면 최종 결과다", async ({
  page,
}) => {
  await expect(chip(page)).toHaveAttribute("data-quality", "final");
  await expect(chip(page)).toHaveText(ko["status.final"]);
  await expect(page.getByTestId("stats-preview")).toBeHidden();
  const final = await places(page);
  expect(final.chip[2]).toBe(112);
  // 스크린 리더에 알리는 문단. 최종만 알리고 미리보기는 알리지 않는다.
  const live = page.locator('p[aria-live="polite"].sr-only');
  await expect(live).toHaveText(ko["status.done_sr"]);

  const drag = await grabNa(page);
  await drag(8);
  await settled(page);
  // 포인터를 누른 채 멈춰 있다. 최종은 오지 않는다.
  await expect(chip(page)).toHaveAttribute("data-quality", "preview");
  await expect(chip(page)).toHaveText(ko["status.preview"]);
  await expect(chip(page)).toHaveCSS("border-top-style", "dashed");
  await expect(chip(page)).toHaveCSS("border-top-width", "1px");
  await expect(page.getByTestId("stats-preview")).toBeVisible();
  await expect(page.getByTestId("stats-preview")).toHaveText(
    ko["stats.preview"],
  );
  expect(await places(page)).toEqual(final);
  await expect(live).toHaveText("");
  const preview = await stats(page);

  await page.mouse.up();
  await expect(chip(page)).toHaveAttribute("data-quality", "final");
  await expect(chip(page)).toHaveText(ko["status.final"]);
  // 최종 결과는 테두리 없는 글자다. 점선 테두리는 미리보기에만 있다.
  await expect(chip(page)).toHaveCSS("border-top-width", "0px");
  await expect(page.getByTestId("stats-preview")).toBeHidden();
  await expect(live).toHaveText(ko["status.done_sr"]);
  // 같은 NA의 최종 영상은 미리보기와 다른 값이다.
  expect(await stats(page)).not.toBe(preview);
  expect(await places(page)).toEqual(final);
});

test("(4) 끌었다가 처음 자리로 되돌려 놓아도 최종 결과가 남는다", async ({
  page,
}) => {
  const before = await stats(page);
  const input = page.getByTestId("control-na-input");
  const na = await input.inputValue();
  const drag = await grabNa(page);
  await drag(6);
  await expect(chip(page)).toHaveAttribute("data-quality", "preview");
  // 처음 값 1.35는 슬라이더의 끝이다. radix는 손잡이 가운데가 아니라 포인터 자리를 값으로 바꾸므로,
  // 잡은 자리보다 더 오른쪽으로 가야 끝값이 된다.
  await drag(-10);
  await expect(input).toHaveValue(na);
  await page.mouse.up();
  await expect(chip(page)).toHaveAttribute("data-quality", "final");
  await expect.poll(() => stats(page)).toBe(before);
});

test("(5) 방향키는 미리보기를 거쳐 잠시 뒤 최종 결과가 된다", async ({
  page,
}) => {
  const seen = await recordQuality(page);
  const thumb = page.getByTestId("control-na-slider").getByRole("slider");
  await thumb.press("ArrowLeft");
  await expect.poll(seen).toContain("preview");
  await expect(chip(page)).toHaveAttribute("data-quality", "final");
  await settled(page);
  expect((await seen()).at(-1)).toBe("final");
});

test("(6) 밀집 L/S는 끄는 동안 미리보기가 한 번도 나오지 않는다", async ({
  page,
}) => {
  await selectPreset(page, "dense_ls");
  const start = await traffic(page);
  const seen = await recordQuality(page);
  const drag = await grabNa(page);
  await drag(20);
  await settled(page);
  await page.mouse.up();
  await settled(page);

  expect((await traffic(page)).computes).toBeGreaterThan(start.computes + 2);
  expect(await seen()).not.toContain("preview");
  await expect(chip(page)).toHaveAttribute("data-quality", "final");
  await expect(page.getByTestId("stats-preview")).toBeHidden();
});

// 선 끝은 기준점 문장이 가장 길어, 기준 줄에 글자가 붙으면 좁은 화면에서 먼저 줄이 바뀐다.
for (const { width, preset } of [
  { width: 390, preset: "l_shape" },
  { width: 390, preset: "line_end" },
  { width: 360, preset: "line_end" },
] as const) {
  test(`(7) ${width} px ${preset}에서도 미리보기와 최종이 배치를 밀지 않는다`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    if (preset !== "l_shape") await selectPreset(page, preset);
    await expect(chip(page)).toHaveAttribute("data-quality", "final");
    // 손잡이를 잡느라 화면이 스크롤되므로 페이지 안의 좌표로 견준다.
    const placed = async () => {
      const p = await places(page);
      const y = await page.evaluate(() => Math.round(window.scrollY));
      return {
        chip: [p.chip[0], p.chip[1] + y, p.chip[2], p.chip[3]],
        title: [p.title[0], p.title[1] + y, p.title[2], p.title[3]],
        conditions: p.conditions + y,
      };
    };
    const final = await placed();
    const drag = await grabNa(page);
    await drag(8);
    await settled(page);
    await expect(chip(page)).toHaveAttribute("data-quality", "preview");
    expect(await placed()).toEqual(final);
    await page.mouse.up();
    await expect(chip(page)).toHaveAttribute("data-quality", "final");
    expect(await placed()).toEqual(final);
  });
}
