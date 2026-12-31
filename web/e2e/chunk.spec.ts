import { readFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { type Browser, expect, type Page, test } from "@playwright/test";
import { ANALYSIS } from "./open";

// 3D 코드는 따로 나뉜 청크다. 2D만 여는 사람은 받지 않고, 못 받으면 다음 할 일이 화면에 있다.
// 파일 이름은 해시가 붙으므로 적지 않는다. 두 화면이 받은 JS를 견주어 알아낸다.

const assets = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../dist/assets",
);
/** three의 WebGLRenderer에만 있는 표지. 압축해도 속성 이름은 남는다. */
const THREE_MARK = "isWebGLRenderer";
const LIMIT_BYTES = 500 * 1024;

/** 받은 파일의 내용은 빌드 출력에서 같은 이름으로 읽는다. */
const built = (url: string) =>
  readFileSync(resolve(assets, basename(new URL(url).pathname)));

/** 이 페이지가 받은 JS의 주소를 모은다. */
function collectScripts(page: Page): Set<string> {
  const scripts = new Set<string>();
  page.on("response", (response) => {
    const url = response.url();
    if (new URL(url).pathname.endsWith(".js")) scripts.add(url);
  });
  return scripts;
}

const sceneCanvas = (page: Page) => page.getByTestId("scene").locator("canvas");

/** 새 context에서 열어 캐시가 없는 상태의 JS를 모은다. */
async function scriptsOf(
  browser: Browser,
  baseURL: string | undefined,
  address: string,
  ready: (page: Page) => Promise<void>,
): Promise<string[]> {
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  const scripts = collectScripts(page);
  await page.goto(address);
  await ready(page);
  await context.close();
  return [...scripts];
}

/** 2D에서는 받지 않고 3D에서만 받는 JS */
async function sceneOnlyScripts(
  browser: Browser,
  baseURL: string | undefined,
): Promise<{ analysis: string[]; only: string[] }> {
  const analysis = await scriptsOf(browser, baseURL, ANALYSIS, async (page) => {
    await expect(page.getByTestId("stat-center")).toHaveText(/\d\.\d{4}/);
  });
  const scene = await scriptsOf(browser, baseURL, "./", async (page) => {
    await expect(page.getByTestId("scene")).toHaveAttribute(
      "data-camera",
      "idle",
    );
  });
  return { analysis, only: scene.filter((url) => !analysis.includes(url)) };
}

test("(1) 2D 분석으로 열면 3D 코드를 받지 않는다", async ({
  browser,
  baseURL,
}) => {
  const { analysis, only } = await sceneOnlyScripts(browser, baseURL);
  expect(analysis.length).toBeGreaterThan(0);
  for (const url of analysis) {
    expect(built(url).includes(THREE_MARK), url).toBe(false);
  }
  expect(only.length).toBeGreaterThan(0);
  expect(only.some((url) => built(url).includes(THREE_MARK))).toBe(true);
});

test("(2) 3D에서만 받는 코드는 gzip으로 500 KB 이하다", async ({
  browser,
  baseURL,
}) => {
  const { only } = await sceneOnlyScripts(browser, baseURL);
  const bytes = only.reduce((sum, url) => sum + gzipSync(built(url)).length, 0);
  test.info().annotations.push({
    type: "scene-chunk-gzip-bytes",
    description: String(bytes),
  });
  console.log(`scene-chunk-gzip-bytes: ${bytes}`);
  expect(bytes).toBeGreaterThan(0);
  expect(bytes).toBeLessThanOrEqual(LIMIT_BYTES);
});

test("(3) 3D 코드를 기다리는 동안 자리 표시가 보이고 배치가 밀리지 않는다", async ({
  page,
  browser,
  baseURL,
}) => {
  const { only } = await sceneOnlyScripts(browser, baseURL);
  let release = () => {};
  const held = new Promise<void>((done) => {
    release = done;
  });
  for (const url of only) {
    await page.route(url, async (route) => {
      await held;
      await route.continue();
    });
  }
  await page.goto("./", { waitUntil: "commit" });
  await expect(page.getByTestId("scene-loading")).toBeVisible();
  // 위의 단계 띠 값이 다 온 뒤에 잰다.
  await expect(page.getByTestId("rail-aerial")).toContainText(/\d\.\d{4}/);
  // 장면 상자의 자리와, 장면 상자 + 주석의 높이. 장면이 온 뒤에 화질의 한 줄이 주석에 더해진다. 글꼴이
  // 넓으면 그 때문에 주석이 한 줄 길어지고 장면 상자가 그만큼 준다(D-44). 기준 글꼴에서는 주석이 그대로라
  // 합이 같으면 장면 상자의 높이도 같다.
  const place = async () => {
    const frame = await page.getByTestId("scene").boundingBox();
    const notes = await page.getByTestId("scene-notes").boundingBox();
    if (!frame || !notes) throw new Error("장면이나 주석의 상자가 없다");
    const { x, y, width, height } = frame;
    return { x, y, width, withNotes: height + notes.height };
  };
  const before = await place();

  release();
  await expect(sceneCanvas(page)).toBeVisible();
  await expect(page.getByTestId("scene")).toHaveAttribute(
    "data-camera",
    "idle",
  );
  await expect(page.getByTestId("scene-loading")).toHaveCount(0);
  expect(await place()).toEqual(before);
});

/** 3D 코드의 요청을 끊고 연다. */
async function openWithoutScene(page: Page, only: string[]) {
  for (const url of only) {
    await page.route(url, (route) => route.abort());
  }
  await page.goto("./");
  await expect(page.getByTestId("scene-error")).toBeVisible();
}

test("(4) 3D 코드를 못 받으면 알리고, 다시 불러오면 값이 남은 채 그린다", async ({
  page,
  browser,
  baseURL,
}) => {
  const { only } = await sceneOnlyScripts(browser, baseURL);
  await openWithoutScene(page, only);
  const error = page.getByTestId("scene-error");
  await expect(error).toHaveAttribute("role", "alert");
  await expect(page.getByTestId("scene-retry")).toBeVisible();
  await expect(page.getByTestId("scene-to-analysis")).toBeVisible();
  // 사이드바와 계산은 영향이 없다.
  const na = page.getByTestId("control-na-input");
  await na.fill("1.1");
  await na.press("Enter");
  await expect
    .poll(() => new URL(page.url()).searchParams.get("na"))
    .toBe("1.1");

  for (const url of only) await page.unroute(url);
  await page.getByTestId("scene-retry").click();
  await expect(sceneCanvas(page)).toBeVisible();
  await expect(page.getByTestId("scene")).toHaveAttribute(
    "data-camera",
    "idle",
  );
  await expect(error).toHaveCount(0);
  await expect(na).toHaveValue("1.10");
  // 누른 버튼이 사라지므로 포커스는 장면 상자에 선다. 문서의 처음으로 떨어지지 않는다.
  await expect(page.getByTestId("scene")).toBeFocused();
});

test("(4c) 다시 불러오는 동안 옮긴 포커스는 빼앗지 않는다", async ({
  page,
  browser,
  baseURL,
}) => {
  const { only } = await sceneOnlyScripts(browser, baseURL);
  await openWithoutScene(page, only);
  let release = () => {};
  const held = new Promise<void>((done) => {
    release = done;
  });
  for (const url of only) {
    await page.unroute(url);
    await page.route(url, async (route) => {
      await held;
      await route.continue();
    });
  }
  await page.getByTestId("scene-retry").click();
  const na = page.getByTestId("control-na-input");
  await na.focus();
  release();
  await expect(sceneCanvas(page)).toBeVisible();
  await expect(page.getByTestId("scene-error")).toHaveCount(0);
  await expect(na).toBeFocused();
});

test("(4b) 다시 불러오기도 실패하면 페이지를 다시 불러오고 값이 남는다", async ({
  page,
  browser,
  baseURL,
}) => {
  const { only } = await sceneOnlyScripts(browser, baseURL);
  await openWithoutScene(page, only);
  const na = page.getByTestId("control-na-input");
  await na.fill("1.1");
  await na.press("Enter");
  // 결과가 그려지면 바로 누른다. 기다리던 주소 쓰기는 다시 불러오기 전에 해야 한다.
  await expect(page.getByTestId("rail-pupil")).toContainText("NA 1.10");

  await page.evaluate(() => Object.assign(window, { __beforeReload: true }));
  await page.getByTestId("scene-retry").click();
  await page.waitForFunction(() => !("__beforeReload" in window));
  await expect(page.getByTestId("scene-error")).toBeVisible();
  await expect(na).toHaveValue("1.10");
});

test("(5) 3D 코드를 못 받으면 2D 분석을 볼 수 있다", async ({
  page,
  browser,
  baseURL,
}) => {
  const { only } = await sceneOnlyScripts(browser, baseURL);
  await openWithoutScene(page, only);
  await page.getByTestId("scene-to-analysis").click();
  await expect(page.getByTestId("plot-aerial")).toBeVisible();
  await expect(page.getByTestId("scene-error")).toHaveCount(0);
  // 3D 화면째 사라지므로 포커스는 헤더의 "2D 분석" 칸에 선다.
  await expect(page.getByTestId("screen-2d")).toBeFocused();
  await expect
    .poll(() => new URL(page.url()).searchParams.get("screen"))
    .toBe("2d");
});
