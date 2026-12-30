import { readFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { ko } from "../src/i18n/ko";
import { openAnalysis } from "./open";
import { blockWebGL } from "./webgl";

// 3D 검사가 도는 브라우저에서 WebGL2가 실제로 되는지 본다(D-38).
// context를 못 만들면 여기서 실패한다. 건너뛰지 않는다.

/** 페이지 안의 새 canvas에 한 프레임을 지우고 한 픽셀을 읽는다. context가 없으면 null이다. */
function drawOneFrame(page: Page) {
  return page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 4;
    canvas.height = 4;
    const gl = canvas.getContext("webgl2");
    if (!gl) return null;
    gl.clearColor(0.2, 0.4, 0.6, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const pixel = new Uint8Array(4);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    const renderer = String(
      gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER),
    );
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return { renderer, pixel: Array.from(pixel) };
  });
}

test("(1) WebGL2 context를 만들어 한 프레임을 그리고 픽셀을 읽는다", async ({
  page,
}) => {
  await page.goto("./");

  const frame = await drawOneFrame(page);

  expect(frame, "WebGL2 context를 만들지 못했다").not.toBeNull();
  expect(frame?.pixel).toEqual([51, 102, 153, 255]);
  const renderer = frame?.renderer ?? "";
  expect(renderer.length).toBeGreaterThan(0);
  test
    .info()
    .annotations.push({ type: "webgl-renderer", description: renderer });
  console.log(`webgl-renderer: ${renderer}`);
});

test("(2) WebGL을 써도 CSP 위반과 바깥 origin 요청이 없다", async ({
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

  await openAnalysis(page);
  // 워커와 .wasm 요청까지 모은 뒤에 본다.
  await expect(
    page.getByTestId("plot-aerial").locator("canvas").first(),
  ).toBeVisible();
  // CSP가 걸려 있지 않으면 위반 0건은 아무것도 말해 주지 않는다.
  await expect(
    page.locator('meta[http-equiv="Content-Security-Policy"]'),
  ).toHaveCount(1);
  expect(await drawOneFrame(page)).not.toBeNull();

  const violations = await page.evaluate(
    () => (window as unknown as { __violations: string[] }).__violations,
  );
  expect(violations).toEqual([]);
  const own = new URL(page.url()).origin;
  expect(origins.length).toBeGreaterThan(0);
  expect(origins.filter((origin) => origin !== own)).toEqual([]);
});

/** 새 canvas마다 그 종류의 context를 달라고 해 받았는지 본다. */
function contextsAvailable(page: Page) {
  return page.evaluate(() => {
    const has = (type: string) =>
      document.createElement("canvas").getContext(type) !== null;
    const offscreen = (type: "webgl2" | "2d") =>
      new OffscreenCanvas(4, 4).getContext(type) !== null;
    return {
      webgl2: has("webgl2"),
      webgl: has("webgl"),
      experimental: has("experimental-webgl"),
      offscreenWebgl2: offscreen("webgl2"),
      twoD: has("2d"),
      offscreenTwoD: offscreen("2d"),
    };
  });
}

test("(3) blockWebGL 뒤에는 WebGL context만 null이다", async ({ page }) => {
  await blockWebGL(page);
  await page.goto("./");

  expect(await contextsAvailable(page)).toEqual({
    webgl2: false,
    webgl: false,
    experimental: false,
    offscreenWebgl2: false,
    twoD: true,
    offscreenTwoD: true,
  });
});

test("(4) WebGL이 없어도 2D 히트맵은 그려진다", async ({ page }) => {
  await blockWebGL(page);
  await page.goto("./");

  const canvas = page.getByTestId("plot-aerial").locator("canvas").first();
  await expect(canvas).toBeVisible();
  const distinctColors = await canvas.evaluate((el) => {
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
  expect(distinctColors).toBeGreaterThanOrEqual(2);
});

test("(5) WebGL이 없으면 2D 분석으로 열고 알리며 3D 코드를 받지 않는다", async ({
  page,
}) => {
  const scripts: string[] = [];
  page.on("response", (response) => {
    const { pathname } = new URL(response.url());
    if (pathname.endsWith(".js")) scripts.push(pathname);
  });
  await blockWebGL(page);
  await page.goto("./");

  await expect(page.getByTestId("plot-aerial")).toBeVisible();
  await expect(page.getByTestId("scene")).toHaveCount(0);
  await expect(page.getByTestId("webgl-notice")).toContainText(
    ko["webgl.unavailable"],
  );
  // 주소를 다 쓴 뒤에도 screen은 그대로다.
  await expect
    .poll(() => new URL(page.url()).searchParams.get("p"))
    .toBe("dense_ls");
  expect(new URL(page.url()).searchParams.has("screen")).toBe(false);

  const scene = page.getByTestId("screen-3d");
  await expect(scene).toHaveAttribute("aria-disabled", "true");
  await scene.hover();
  await expect(page.getByRole("tooltip")).toHaveText(
    ko["screen.scene_disabled"],
  );
  await scene.click({ force: true });
  await expect(page.getByTestId("plot-aerial")).toBeVisible();
  await expect(page.getByTestId("scene")).toHaveCount(0);
  await expect(page.getByTestId("screen-2d")).toHaveAttribute(
    "data-state",
    "on",
  );

  const assets = resolve(
    dirname(fileURLToPath(import.meta.url)),
    "../dist/assets",
  );
  expect(scripts.length).toBeGreaterThan(0);
  for (const path of scripts) {
    const code = readFileSync(resolve(assets, basename(path)));
    expect(code.includes("isWebGLRenderer"), path).toBe(false);
  }
});

test("(6) 3D 화면도 CSP 위반과 바깥 origin 요청이 없다", async ({ page }) => {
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

  await page.goto("./");
  await expect(page.getByTestId("scene")).toHaveAttribute(
    "data-camera",
    "idle",
  );
  await expect(page.getByTestId("rail-aerial")).toContainText(/\d\.\d{4}/);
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
