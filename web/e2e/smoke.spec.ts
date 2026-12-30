import { expect, test } from "@playwright/test";
import { openAnalysis } from "./open";

// 행복 경로 스모크. Plan 01에서는 의도적으로 실패(RED)한다:
// app-title과 aerial 히트맵은 Plan 02/03이 만든다.
test("행복 경로: 기본 프리셋의 aerial image 히트맵과 중심 세기가 보인다", async ({
  page,
}) => {
  const consoleErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      consoleErrors.push(msg.text());
    }
  });
  page.on("pageerror", (err) => consoleErrors.push(String(err)));

  const wasmResponses: { url: string; status: number; contentType: string }[] =
    [];
  page.on("response", (res) => {
    if (res.url().endsWith(".wasm")) {
      wasmResponses.push({
        url: res.url(),
        status: res.status(),
        contentType: res.headers()["content-type"] ?? "",
      });
    }
  });

  await openAnalysis(page, "./");

  // (a) 제목
  await expect(page.getByTestId("app-title")).toBeVisible();

  // (b) 히트맵 canvas에 서로 다른 색 픽셀이 2종 이상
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

  // (c) 중심 세기: 소수 4자리, 0 < x < 1.2
  const centerText = (await page.getByTestId("stat-center").innerText()).trim();
  expect(centerText).toMatch(/\b\d+\.\d{4}\b/);
  const center = Number.parseFloat(
    centerText.match(/\d+\.\d{4}/)?.[0] ?? "NaN",
  );
  expect(center).toBeGreaterThan(0);
  expect(center).toBeLessThan(1.2);

  // (d) 콘솔 error 없음
  expect(consoleErrors).toEqual([]);

  // (e) .wasm 응답이 있으면 200 + application/wasm
  for (const r of wasmResponses) {
    expect(r.status, r.url).toBe(200);
    expect(r.contentType, r.url).toContain("application/wasm");
  }
});
