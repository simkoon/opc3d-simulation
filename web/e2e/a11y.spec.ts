import { expect, type Page, test } from "@playwright/test";
import { ko } from "../src/i18n/ko";
import { openAnalysis } from "./open";

// 접근성의 e2e(UX-03, 02-UI-SPEC "Accessibility Contract"): 탭 순서, 포커스 표시, 접근 가능한 이름,
// 움직임 줄이기, 좁은 폭과 200% 확대, 강제 색, 언어와 알림 영역. 검사할 요소는 손으로 적지 않고
// 문서에서 모은다. 새 컨트롤이 생기면 저절로 검사 대상이 된다. 순서만은 규격이 정한 것이라 적는다.
// 고정 sleep을 쓰지 않는다.

/** 처음 화면의 Tab 순서(UI-SPEC). 뒤로는 문서의 처음으로 돌아간다. */
const TAB_ORDER = [
  // 화면 전환은 토글 묶음이라 고른 칸 하나만 Tab을 받는다.
  "screen-2d",
  "share-copy",
  "verified-badge",
  "verified-link",
  "rail-source",
  "rail-mask",
  "rail-pupil",
  "rail-aerial",
  "rail-wafer",
  "preset-radio-dense_ls",
  "controls-reset",
  "control-pitch-slider",
  "control-pitch-input",
  "control-cd-slider",
  "control-cd-input",
  "optics-reset",
  "illum-annular",
  "control-sigma_out-slider",
  "control-sigma_out-input",
  "control-sigma_in-slider",
  "control-sigma_in-input",
  "control-na-slider",
  "control-na-input",
  "control-defocus-slider",
  "control-defocus-input",
  "control-dose-slider",
  "control-dose-input",
  "resist-reset",
  "control-diffusion-slider",
  "control-diffusion-input",
  "view-roi",
  "plot-interact-mask",
  "plot-interact-aerial",
  "cutline-handle",
  // 범례의 1.0 눈금. testid는 범례에 있다.
  "legend-aerial",
  "cutline-horizontal",
  "cutline-position-input",
  "plot-cutline",
];

/** 사이드바의 컨트롤. 두 화면이 같다. */
const SIDEBAR = TAB_ORDER.slice(
  TAB_ORDER.indexOf("preset-radio-dense_ls"),
  TAB_ORDER.indexOf("control-diffusion-input") + 1,
);

/**
 * 3D 화면의 Tab 순서(02.1-UI-SPEC "Accessibility Contract", 1280 x 720). 묶음은 고른 칸 하나만 Tab을
 * 받고, 장면 상자 안은 부품 라벨, 표시 토글, 다음 버튼, 시점 버튼의 순서다.
 */
const sceneTabOrder = (next: string[]) => [
  "screen-3d",
  ...TAB_ORDER.slice(1, TAB_ORDER.indexOf("preset-radio-dense_ls")),
  ...SIDEBAR,
  "ladder-machine",
  "scene",
  "part-laser",
  "part-illuminator",
  "part-reticle",
  "part-lens",
  "part-hood",
  "part-stage",
  "show-light",
  ...next,
  "rotate-left",
  "rotate-right",
  "zoom-in",
  "zoom-out",
  "view-reset",
];

/** aerial 플롯은 문서 처음에서 이 횟수 안의 Tab으로 닿아야 한다. */
const AERIAL_WITHIN = 35;

/** 키보드나 포인터로 다루는 요소. 여기서 검사 대상을 모은다. */
const INTERACTIVE =
  "button, input, select, textarea, summary, a[href], [tabindex]:not([tabindex='-1']), [role='slider'], [role='radio']";

/** 접근 가능한 이름이 있어야 하는 요소. 범례 눈금처럼 역할이 없는 글자는 글자 자체가 내용이다. */
const NAMED =
  "button, input, select, textarea, summary, a[href], [role='slider'], [role='radio'], [role='img'][tabindex='0']";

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

async function open(page: Page, query = "") {
  await openAnalysis(page, `./${query}`);
  await expect(page.getByTestId("stat-center")).toHaveText(/\d\.\d{4}/);
}

/** 컨트롤이 가장 많은 구성 */
async function quadrupole(page: Page) {
  await page.getByTestId("illum-quadrupole").click();
  await expect(page.getByTestId("control-pole_angle-input")).toBeVisible();
  await expect(page.getByTestId("orient-quasar")).toBeVisible();
}

async function commit(page: Page, field: string, value: string) {
  const input = page.getByTestId(`control-${field}-input`);
  await input.fill(value);
  await input.press("Enter");
}

interface Found {
  /** 문서에서 모은 순번. `[data-a11y="n"]`으로 다시 찾는다. */
  n: number;
  id: string;
  tabIndex: number;
  /** 방향키로 옮겨 다니는 묶음(라디오, 토글)의 칸인가 */
  roving: boolean;
  /** 묶음 자체라면 그 칸들의 순번. Tab을 받아 곧바로 칸에 넘긴다. */
  members: number[];
}

/** 문서에서 보이는 조작 요소를 모아 순번을 붙인다. */
function collect(page: Page, selector: string): Promise<Found[]> {
  return page.evaluate((selector) => {
    for (const old of document.querySelectorAll("[data-a11y]")) {
      old.removeAttribute("data-a11y");
    }
    const elements = [
      ...document.querySelectorAll<HTMLElement>(selector),
    ].filter(
      (el) =>
        el.checkVisibility({ visibilityProperty: true }) &&
        !el.closest("[aria-hidden='true'], [inert]"),
    );
    return elements.map((el, n) => {
      el.setAttribute("data-a11y", String(n));
      const own =
        el.closest("[data-testid]")?.getAttribute("data-testid") ?? "";
      return {
        n,
        id: own || el.getAttribute("aria-label") || el.textContent || "",
        tabIndex: el.tabIndex,
        roving: el.getAttribute("role") === "radio",
        members: el.matches("[role='radiogroup'], [role='group']")
          ? elements.flatMap((m, i) => (m !== el && el.contains(m) ? [i] : []))
          : [],
      };
    });
  }, selector);
}

interface Stop {
  n: number | null;
  id: string;
  outline: boolean;
  ring: boolean;
  inViewport: boolean;
}

/** 지금 포커스를 받은 요소. 문서 밖(body)이면 null이다. */
function focused(page: Page): Promise<Stop | null> {
  return page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el || el === document.body) return null;
    const s = getComputedStyle(el);
    const n = el.getAttribute("data-a11y");
    const box = el.getBoundingClientRect();
    const transparent = /(?:,\s*0\)|\/\s*0\)|^transparent$)/;
    return {
      n: n === null ? null : Number(n),
      id: el.closest("[data-testid]")?.getAttribute("data-testid") ?? "",
      outline:
        s.outlineStyle !== "none" &&
        Number.parseFloat(s.outlineWidth) >= 2 &&
        !transparent.test(s.outlineColor),
      ring: s.boxShadow !== "none",
      inViewport:
        box.bottom > 0 &&
        box.top < window.innerHeight &&
        box.right > 0 &&
        box.left < window.innerWidth,
    };
  });
}

/**
 * 문서 처음부터 Tab을 눌러 처음 요소로 돌아올 때까지 지난 곳. 돌아오지 못하면(갇힘) 실패한다.
 * 조작 요소의 순번은 `collect`가 붙인 것이다.
 */
async function tabWalk(page: Page): Promise<Stop[]> {
  // 누른 곳이 다음 Tab의 출발점이 된다. 제목은 문서의 맨 앞이다.
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
  await page.getByTestId("app-title").click();
  const stops: Stop[] = [];
  for (let i = 0; i < 90; i++) {
    await page.keyboard.press("Tab");
    const stop = await focused(page);
    // 마지막 요소 다음은 문서 밖이다. 한 번 더 누르면 처음으로 돌아온다.
    if (!stop) continue;
    const first = stops[0];
    if (first && stop.n === first.n && stop.id === first.id) return stops;
    stops.push(stop);
  }
  throw new Error(
    `Tab이 처음으로 돌아오지 않는다: ${stops.map((s) => s.id).join(" > ")}`,
  );
}

/** 포커스 표시가 보이지 않는 곳. 손잡이는 히트맵 위라 outline과 후광의 이중 링이다. */
const withoutFocusMark = (stops: Stop[]) =>
  stops
    .filter((s) => !s.outline || (s.id === "cutline-handle" && !s.ring))
    .map((s) => s.id);

test("(1) 처음 화면의 Tab 순서가 규격과 같고 aerial 플롯까지 35번 안이다", async ({
  page,
}) => {
  await open(page);
  await collect(page, INTERACTIVE);
  const reached = (await tabWalk(page)).map((s) => s.id);
  expect(reached).toEqual(TAB_ORDER);
  expect(reached.indexOf("plot-interact-aerial") + 1).toBeLessThanOrEqual(
    AERIAL_WITHIN,
  );
});

/** 모은 조작이 모두 Tab이나, Tab이 닿은 묶음 안의 방향키로 닿는지와 포커스 표시를 본다. */
async function expectAllReachable(page: Page) {
  const all = await collect(page, INTERACTIVE);
  const stops = await tabWalk(page);
  const reached = new Set(stops.map((s) => s.n));
  expect(
    all
      .filter(
        (c) =>
          c.tabIndex >= 0 &&
          !reached.has(c.n) &&
          !c.members.some((m) => reached.has(m)),
      )
      .map((c) => c.id),
  ).toEqual([]);
  // Tab이 서지 않는 조작은 방향키 묶음의 다른 칸뿐이다.
  expect(
    all.filter((c) => c.tabIndex < 0 && !c.roving).map((c) => c.id),
  ).toEqual([]);
  // 문서에서 모으지 못한 곳에 Tab이 서지 않는다.
  expect(stops.filter((s) => s.n === null).map((s) => s.id)).toEqual([]);
  expect(withoutFocusMark(stops)).toEqual([]);
  expect(stops.filter((s) => !s.inViewport).map((s) => s.id)).toEqual([]);
}

test("(2) 쿼드러폴에서도 모든 조작에 닿고 포커스가 보이며 갇히지 않는다", async ({
  page,
}) => {
  await open(page);
  await expectAllReachable(page);
  await quadrupole(page);
  await expectAllReachable(page);
});

test("(3) 링크 알림이 보이는 화면에서도 알림의 버튼에 닿고 포커스가 보인다", async ({
  page,
}) => {
  await openAnalysis(page, "./?v=1&p=dense_ls&na=2");
  await expect(page.getByTestId("link-notice")).toBeVisible();
  await expect(page.getByTestId("control-na-input")).toHaveValue("2.00");
  await expectAllReachable(page);
});

test("(4) 묶음의 다른 칸은 방향키로 닿는다", async ({ page }) => {
  await open(page);
  await quadrupole(page);
  // 형태를 바꾸면 방향 묶음이 사라지므로 조명 형태를 마지막에 본다.
  for (const first of [
    "preset-radio-dense_ls",
    "orient-cquad",
    "view-roi",
    "cutline-horizontal",
    "illum-quadrupole",
  ]) {
    const item = page.getByTestId(first);
    const members = await item.evaluate((el) =>
      [
        ...(el
          .closest("[role='radiogroup'], [role='group']")
          ?.querySelectorAll("[role='radio']") ?? []),
      ].map((m) => m.getAttribute("data-testid")),
    );
    expect(members.length, first).toBeGreaterThan(1);
    await item.focus();
    const visited = new Set([first]);
    let at = first;
    for (let i = 1; i < members.length; i++) {
      await page.keyboard.press("ArrowRight");
      // 포커스는 누른 다음 작업에서 옮겨 간다.
      await expect.poll(async () => (await focused(page))?.id).not.toBe(at);
      const stop = await focused(page);
      at = stop?.id ?? "";
      expect(stop?.outline, `${first} > ${stop?.id}`).toBe(true);
      visited.add(stop?.id ?? "");
    }
    expect([...visited].sort(), first).toEqual([...members].sort());
  }
});

test("(5) 포커스 검사는 outline을 지운 화면에서 걸린다", async ({ page }) => {
  await open(page);
  await page.addStyleTag({
    content: "*:focus-visible { outline: none !important; }",
  });
  await collect(page, INTERACTIVE);
  const stops = await tabWalk(page);
  expect(withoutFocusMark(stops).length).toBe(stops.length);
});

/** 접근 가능한 이름이 비어 있는 조작이 없는지 본다. */
async function expectNames(page: Page) {
  const all = await collect(page, NAMED);
  expect(all.length).toBeGreaterThan(20);
  for (const c of all) {
    await expect(
      page.locator(`[data-a11y="${c.n}"]`),
      c.id,
    ).toHaveAccessibleName(/\S/);
  }
  // 접근성 트리에도 이름 없는 조작이 없다. 이름이 있으면 역할 뒤에 따옴표 글자가 온다.
  const snapshot = await page.locator("body").ariaSnapshot();
  expect(
    snapshot
      .split("\n")
      .filter((line) =>
        /^\s*- '?(button|link|radio|radiogroup|slider|textbox|img)\b(?! ")/.test(
          line,
        ),
      ),
  ).toEqual([]);
}

test("(6) 모든 버튼, 입력, 슬라이더, 라디오에 접근 가능한 이름이 있다", async ({
  page,
}) => {
  await open(page);
  await expectNames(page);
  await quadrupole(page);
  await expectNames(page);
  await openAnalysis(page, "./?v=1&p=dense_ls&na=2");
  await expect(page.getByTestId("link-notice")).toBeVisible();
  await expectNames(page);
});

/** 전환이나 애니메이션 시간이 0보다 큰 요소와 가상 요소 */
function moving(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    for (const el of document.querySelectorAll("*")) {
      for (const pseudo of [null, "::before", "::after"]) {
        const s = getComputedStyle(el, pseudo);
        const longer = [s.transitionDuration, s.animationDuration].some(
          (list) => list.split(",").some((d) => Number.parseFloat(d) > 0),
        );
        if (longer) {
          out.push(
            `${el.getAttribute("data-testid") ?? el.tagName}${pseudo ?? ""}`,
          );
        }
      }
    }
    return out;
  });
}

/** 단계를 누를 때 화면이 청한 스크롤 방식을 모은다. */
async function scrollBehaviours(page: Page): Promise<string[]> {
  await page.evaluate(() => {
    const seen: string[] = [];
    (window as unknown as { __scrolls: string[] }).__scrolls = seen;
    const real = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (arg) {
      seen.push((typeof arg === "object" && arg.behavior) || "unset");
      real.call(this, arg);
    };
  });
  for (const id of ["source", "mask", "pupil", "aerial"]) {
    await page.getByTestId(`rail-${id}`).click();
  }
  return page.evaluate(
    () => (window as unknown as { __scrolls: string[] }).__scrolls,
  );
}

test("(7) 움직임 줄이기에서는 전환과 회전이 0이고 단계를 눌러도 부드러운 스크롤이 없다", async ({
  page,
}) => {
  await open(page);
  // 대조: 설정이 없으면 같은 검사에 걸리는 요소가 있고 스크롤은 부드럽다.
  expect((await moving(page)).length).toBeGreaterThan(0);
  expect(await scrollBehaviours(page)).toEqual(Array(4).fill("smooth"));

  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page);
  await quadrupole(page);
  expect(await moving(page)).toEqual([]);
  // 툴팁, 링크 상자, 알림 줄처럼 나중에 생기는 것도 본다.
  await page.getByTestId("verified-badge").focus();
  await expect(page.getByRole("tooltip").first()).toBeVisible();
  expect(await moving(page)).toEqual([]);
  await commit(page, "na", "2");
  await expect(page.getByTestId("control-na-error")).toBeVisible();
  await page.getByTestId("share-copy").click({ force: true });
  await expect(page.getByTestId("share-fallback")).toBeVisible();
  expect(await moving(page)).toEqual([]);
  await page.keyboard.press("Escape");
  await commit(page, "na", "1.35");
  await expect(page.getByTestId("control-na-error")).toHaveCount(0);
  expect(await scrollBehaviours(page)).toEqual(Array(4).fill("auto"));
});

/**
 * 잘렸거나 넘친 곳. 네 패널과 모든 조작은 문서 폭 안에 있고, 글자를 직접 담은 상자는 글자가 넘치지
 * 않는다. 화면에서 숨긴 글자(sr-only)는 보지 않는다.
 */
async function expectFits(page: Page, label: string) {
  const found = await page.evaluate((interactive) => {
    const width = document.documentElement.clientWidth;
    const name = (el: Element) =>
      el.closest("[data-testid]")?.getAttribute("data-testid") ??
      (el.textContent ?? "").slice(0, 30);
    const visible = (el: Element) =>
      el.checkVisibility({ visibilityProperty: true }) &&
      !el.closest(".sr-only");
    const panels = ["mask", "aerial", "cutline", "pupil"].map((id) =>
      document.querySelector(`section[aria-labelledby="${id}-title"]`),
    );
    const outside = [
      ...panels.filter((p) => p !== null),
      ...document.querySelectorAll(interactive),
    ]
      .filter(visible)
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return r.left < -0.5 || r.right > width + 0.5;
      })
      .map(name);
    const clipped = [...document.querySelectorAll<HTMLElement>("body *")]
      .filter(
        (el) =>
          el instanceof HTMLElement &&
          visible(el) &&
          // 1px 상자는 화면에서 숨긴 글자다(sr-only와 그 반응형).
          el.clientWidth > 1 &&
          [...el.childNodes].some(
            (n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim(),
          ) &&
          (el.scrollWidth > el.clientWidth + 1 ||
            el.scrollHeight > el.clientHeight + 1),
      )
      .map(
        (el) =>
          `${name(el)}: ${el.scrollWidth}x${el.scrollHeight} > ${el.clientWidth}x${el.clientHeight}`,
      );
    return {
      overflowX: document.documentElement.scrollWidth - width,
      panels: panels.filter((p) => p !== null).length,
      outside,
      clipped,
    };
  }, INTERACTIVE);
  expect(found, label).toEqual({
    overflowX: 0,
    panels: 4,
    outside: [],
    clipped: [],
  });
}

for (const [name, width, height] of [
  ["360px", 360, 740],
  // 1280 x 720을 200%로 확대한 것과 같은 CSS 크기다.
  ["200% 확대", 640, 360],
] as const) {
  test(`(8) ${name}에서 가로 스크롤과 잘린 내용이 없다`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page);
    await expectFits(page, "기본");
    await quadrupole(page);
    await expectFits(page, "쿼드러폴");
    // 긴 위반 문장과 계산되지 않음
    await commit(page, "na", "2");
    await expect(page.getByTestId("control-na-error")).toBeVisible();
    await expectFits(page, "범위 밖 NA");
    await page.getByTestId("share-copy").click({ force: true });
    await expect(page.getByTestId("share-fallback")).toBeInViewport({
      ratio: 1,
    });
    // 링크 알림 줄과 두 버튼
    await openAnalysis(page, "./?v=1&p=dense_ls&na=2");
    await expect(page.getByTestId("link-open-default")).toBeVisible();
    await expectFits(page, "링크 알림");
  });
}

/** 단계 칸 아래쪽 2px 띠의 화면 픽셀 */
async function underline(page: Page, step: string) {
  const box = await page.getByTestId(`rail-${step}`).boundingBox();
  if (!box) throw new Error(`rail-${step}의 위치를 알 수 없다`);
  const shot = await page.screenshot({
    clip: { x: box.x + 4, y: box.y + box.height - 2, width: 24, height: 2 },
  });
  return shot.toString("base64");
}

/** 플롯의 테두리를 뺀 안쪽 화면 픽셀 */
async function plotPixels(page: Page, id: string) {
  const plot = page.getByTestId(id);
  await plot.scrollIntoViewIfNeeded();
  const box = await plot.boundingBox();
  if (!box) throw new Error(`${id}의 위치를 알 수 없다`);
  const shot = await page.screenshot({
    clip: {
      x: box.x + 8,
      y: box.y + 8,
      width: box.width - 16,
      height: box.height - 16,
    },
  });
  return shot.toString("base64");
}

test("(9) 강제 색에서 고른 것과 지금 단계가 선으로 구분되고 히트맵은 그대로다", async ({
  page,
}) => {
  await open(page);
  const before = [
    await plotPixels(page, "plot-mask"),
    await plotPixels(page, "plot-aerial"),
  ];
  await page.emulateMedia({ forcedColors: "active" });
  expect(await plotPixels(page, "plot-mask")).toBe(before[0]);
  expect(await plotPixels(page, "plot-aerial")).toBe(before[1]);

  // 고른 것은 2px 테두리, 고르지 않은 것은 1px이다.
  for (const [chosen, other] of [
    ["illum-annular", "illum-conventional"],
    ["preset-radio-dense_ls", "preset-radio-iso_line"],
    ["view-roi", "view-full"],
    ["cutline-horizontal", "cutline-vertical"],
  ]) {
    await expect(page.getByTestId(chosen)).toHaveCSS("border-top-width", "2px");
    await expect(page.getByTestId(other)).toHaveCSS("border-top-width", "1px");
  }

  // 지금 보는 단계만 밑줄이 있다. 바탕색은 강제 색에서 사라진다.
  const expectCurrent = async (current: string) => {
    await expect(page.getByTestId(`rail-${current}`)).toHaveAttribute(
      "aria-current",
      "step",
    );
    const others = ["source", "mask", "pupil", "aerial"].filter(
      (s) => s !== current,
    );
    const plain = await underline(page, others[0]);
    expect(await underline(page, current), current).not.toBe(plain);
    for (const step of others) {
      expect(await underline(page, step), `${current}: ${step}`).toBe(plain);
    }
  };
  await page.mouse.move(2, 2);
  await expectCurrent("aerial");
  // 치수 칸은 마스크 단계다. 프리셋 항목은 툴팁이 띠를 덮어 쓰지 않는다.
  await page.getByTestId("control-pitch-input").focus();
  await expectCurrent("mask");
});

// 퓨필 그림도 히트맵처럼 데이터다. 흰색의 불투명도로 그리는 스펙트럼과 SVG 글자는 강제 색이
// 바탕만 바꾸면 사라지거나 읽히지 않는다.
for (const preset of ["dense_ls", "iso_line"]) {
  test(`(11) 강제 색에서도 ${preset}의 퓨필 그림은 그대로다`, async ({
    page,
  }) => {
    await open(page);
    await page.getByTestId(`preset-radio-${preset}`).click();
    await expect(page.getByTestId("pupil-view").getByRole("img")).toBeVisible();
    await expect(page.getByTestId("rail-aerial")).toContainText(/\d\.\d{4}/);
    // 누른 항목의 툴팁과 포커스를 치운다.
    await page.getByTestId("app-title").click();
    await expect(page.getByRole("tooltip")).toHaveCount(0);
    const before = await plotPixels(page, "pupil-view");
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ forcedColors: "active", colorScheme });
      expect(await plotPixels(page, "pupil-view"), colorScheme).toBe(before);
    }
  });
}

/** 값이 바뀌면 읽히는 영역. 꺼 둔 것(off)은 뺀다. */
const live = (page: Page) =>
  page.evaluate(() => ({
    explicit: [
      ...document.querySelectorAll("[aria-live]:not([aria-live='off'])"),
    ].map(
      (el) => el.getAttribute("data-testid") ?? `${el.tagName}.${el.className}`,
    ),
    // 역할만으로 읽히는 영역. 링크 알림 줄(status)은 알림이 없으면 비어 있다.
    implicit: [
      ...document.querySelectorAll(
        "[role='status'], [role='alert'], [role='log'], output",
      ),
    ].map((el) => `${el.getAttribute("role")}:${el.textContent}`),
  }));

test("(10) 언어는 ko이고 알림 영역은 앱 알림과 포커스된 읽기값 줄뿐이다", async ({
  page,
}) => {
  await open(page);
  await expect(page.locator("html")).toHaveAttribute("lang", "ko");
  await expect(page).toHaveTitle(ko["app.title"]);
  const silent = { explicit: ["P.sr-only"], implicit: ["status:"] };
  expect(await live(page)).toEqual(silent);
  for (const [plot, line] of [
    ["plot-interact-mask", "readout-mask"],
    ["plot-interact-aerial", "readout-aerial"],
    ["plot-cutline", "readout-cutline"],
  ]) {
    await page.getByTestId(plot).focus();
    await expect(page.getByTestId(line)).toHaveAttribute("aria-live", "polite");
    expect(await live(page)).toEqual({
      ...silent,
      explicit: ["P.sr-only", line],
    });
  }
});

/** 3D 장면을 열고 첫 도착과 첫 결과까지 기다린다. 장비 단계면 라벨의 자리잡기도 기다린다. */
async function openScene(page: Page, query = "") {
  await page.goto(`./${query}`);
  await expect(page.getByTestId("scene")).toHaveAttribute(
    "data-camera",
    "idle",
  );
  await expect(page.getByTestId("scene")).toHaveAttribute(
    "data-result-version",
    /\d/,
  );
  if (!query.includes("at=pattern")) {
    await expect(page.getByTestId("part-stage")).toBeVisible();
  }
}

for (const [query, next] of [
  ["", []],
  ["?at=stage", ["next-level"]],
] as const) {
  test(`(12) 3D 화면${query}의 Tab 순서가 규격과 같고 포커스가 보인다`, async ({
    page,
  }) => {
    await openScene(page, query);
    await collect(page, INTERACTIVE);
    const stops = await tabWalk(page);
    expect(stops.map((s) => s.id)).toEqual(sceneTabOrder([...next]));
    expect(withoutFocusMark(stops)).toEqual([]);
    expect(stops.filter((s) => !s.inViewport).map((s) => s.id)).toEqual([]);
  });
}

test("(13) 3D 화면의 모든 버튼과 토글에 접근 가능한 이름이 있다", async ({
  page,
}) => {
  await openScene(page);
  await expectNames(page);
  await openScene(page, "?at=pattern&show=resist");
  await page.getByTestId("section-toggle").click();
  await expectNames(page);
});

test("(14) 강제 색에서 장면의 그림은 그대로이고 고른 것은 Highlight 테두리다", async ({
  page,
}) => {
  await page.emulateMedia({ forcedColors: "active" });
  await openScene(page);
  const lens = page.getByTestId("part-lens");
  await lens.click();
  await expect(lens).toHaveAttribute("aria-current", "true");
  await expect(
    page.getByTestId("scene").getByTestId("scene-view").locator("canvas"),
  ).toHaveCSS("forced-color-adjust", "none");
  const highlight = await page.evaluate(() => {
    const probe = document.body.appendChild(document.createElement("span"));
    probe.style.color = "Highlight";
    const { color } = getComputedStyle(probe);
    probe.remove();
    return color;
  });
  for (const chosen of ["part-lens", "ladder-machine", "show-light"]) {
    await expect(page.getByTestId(chosen)).toHaveCSS(
      "border-top-color",
      highlight,
    );
  }
  await expect(page.getByTestId("part-hood")).not.toHaveCSS(
    "border-top-color",
    highlight,
  );
});
