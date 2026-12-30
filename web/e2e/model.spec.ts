import { expect, type Page, test } from "@playwright/test";
import { ko } from "../src/i18n/ko";

// 장비 단계의 컷어웨이 모형, 캔버스 아래 주석, 빛의 길(SCN-01, SCN-02, D-28, D-30). 소프트웨어 GL에서도
// 돈다. 픽셀이 아니라 장면 상자의 `data-*`와 DOM을 본다. 시간이 아니라 상태를 기다린다.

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

async function open(page: Page, address = "./") {
  await page.goto(address);
  await expect(scene(page)).toHaveAttribute("data-camera", "idle");
}

test("(1) 맨 주소는 콘솔 오류 없이 부품 여섯의 장비를 세운다", async ({
  page,
}) => {
  await open(page);
  await expect(scene(page)).toHaveAttribute("data-level", "machine");
  await expect(scene(page)).toHaveAttribute("data-parts", "6");
});

test("(1b) 엔진을 불러오는 중에도 장비 형상은 보인다", async ({ page }) => {
  // .wasm 요청에 답하지 않아 엔진이 불러오는 중에 머문다.
  await page.route("**/*.wasm", () => {});
  await open(page);
  await expect(scene(page)).toHaveAttribute("data-parts", "6");
  await expect(page.getByTestId("result-status")).toHaveText(
    ko["status.loading_engine"],
  );
});

test("(2) 개념 모델과 193 nm 주석이 어느 정거장과 단계에서나 캔버스 아래에 있다", async ({
  page,
}) => {
  for (const address of [
    "./",
    "./?v=1&at=lens",
    "./?v=1&at=wafer",
    "./?v=1&at=pattern",
  ]) {
    await open(page, address);
    const notes = page.getByTestId("scene-notes");
    await expect(notes).toContainText(ko["note.conceptual"]);
    await expect(notes).toContainText(ko["note.beam"]);
    const box = await scene(page).boundingBox();
    const below = await notes.boundingBox();
    if (!box || !below) throw new Error("상자가 없다");
    expect(below.y).toBeGreaterThanOrEqual(box.y + box.height);
  }
  expect(ko["note.conceptual"]).toBe(
    "공개 자료에 바탕한 개념 모델이며 특정 장비의 설계가 아닙니다.",
  );
  expect(ko["note.beam"]).toBe(
    "193 nm 빛은 눈에 보이지 않아 보라색으로 그렸습니다.",
  );
  // 1280 x 720에서 주석이 더해져도 3D 화면에는 페이지 스크롤이 없다.
  expect(
    await page.evaluate(() => {
      const root = document.documentElement;
      return root.scrollHeight - root.clientHeight;
    }),
  ).toBe(0);
});

test("(3) 장비 단계에는 웨이퍼와 레티클의 치수 라벨이 장면 안에 있다", async ({
  page,
}) => {
  await open(page);
  const box = await scene(page).boundingBox();
  if (!box) throw new Error("상자가 없다");
  const texts = {
    "dim-wafer": "웨이퍼 지름 300 mm",
    "dim-reticle": "레티클 152 mm",
  };
  const covers = [
    page.getByTestId("scale-badge").locator(".."),
    page.getByTestId("next-level"),
    page.getByTestId("view-buttons"),
  ];
  for (const [id, text] of Object.entries(texts)) {
    const label = page.getByTestId(id);
    await expect(label).toHaveText(text);
    await expect(label).toBeVisible();
    const at = await label.boundingBox();
    if (!at) throw new Error("라벨이 없다");
    expect(at.x).toBeGreaterThanOrEqual(box.x);
    expect(at.y).toBeGreaterThanOrEqual(box.y);
    expect(at.x + at.width).toBeLessThanOrEqual(box.x + box.width);
    expect(at.y + at.height).toBeLessThanOrEqual(box.y + box.height);
    for (const cover of covers) {
      const over = await cover.boundingBox();
      if (!over) throw new Error("겹침 상자가 없다");
      const apart =
        at.x + at.width <= over.x ||
        over.x + over.width <= at.x ||
        at.y + at.height <= over.y ||
        over.y + over.height <= at.y;
      expect(apart, id).toBe(true);
    }
  }
});

test("(4) 3D 화면은 CSP를 어기지 않고 바깥으로 요청하지 않는다", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const w = window as unknown as { __violations: string[] };
    w.__violations = [];
    window.addEventListener("securitypolicyviolation", (event) => {
      w.__violations.push(`${event.violatedDirective} ${event.blockedURI}`);
    });
  });
  const origins: string[] = [];
  page.on("request", (request) => {
    origins.push(new URL(request.url()).origin);
  });

  await open(page);
  await expect(scene(page)).toHaveAttribute("data-parts", "6");
  await expect(
    page.locator('meta[http-equiv="Content-Security-Policy"]'),
  ).toHaveCount(1);

  const violations = await page.evaluate(
    () => (window as unknown as { __violations: string[] }).__violations,
  );
  expect(violations).toEqual([]);
  const own = new URL(page.url()).origin;
  expect(origins.length).toBeGreaterThan(0);
  expect(origins.filter((origin) => origin !== own)).toEqual([]);
});

test("(5) 2D와 3D를 다섯 번 오가도 오류가 없고 장비가 다시 선다", async ({
  page,
}) => {
  await open(page);
  for (let turn = 0; turn < 5; turn += 1) {
    await page.getByTestId("screen-2d").click();
    await expect(page.getByTestId("plot-aerial")).toBeVisible();
    await expect(scene(page)).toHaveCount(0);
    await page.getByTestId("screen-3d").click();
    await expect(scene(page)).toHaveAttribute("data-camera", "idle");
    await expect(scene(page)).toHaveAttribute("data-parts", "6");
  }
});
