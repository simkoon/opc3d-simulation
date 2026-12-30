import { expect, type Page, test } from "@playwright/test";
import { ko } from "../src/i18n/ko";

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
