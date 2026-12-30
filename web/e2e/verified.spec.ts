import { expect, test } from "@playwright/test";
import { openAnalysis } from "./open";

// 헤더의 "검증됨" 표시와 검증 근거 링크(D-18).
// 링크의 주소는 빌드 시점에 정해진다(VITE_VERIFICATION_DOC_URL, GITHUB_REPOSITORY, git origin 순서).

test("(1) 헤더에 검증됨 표시가 있다", async ({ page }) => {
  await openAnalysis(page, "./");
  await expect(page.getByTestId("verified-badge")).toHaveText("검증됨");
});

test("(2) 검증 근거 링크가 https 주소로 README의 validation 앵커를 가리킨다", async ({
  page,
}) => {
  await openAnalysis(page, "./");
  const link = page.getByTestId("verified-link");
  await expect(
    link,
    "링크가 없다. 빌드에 VITE_VERIFICATION_DOC_URL 또는 GITHUB_REPOSITORY가 필요하다",
  ).toHaveCount(1);
  await expect(link).toContainText("검증 근거 보기");
  const href = await link.getAttribute("href");
  expect(href).toMatch(/^https:\/\//);
  expect(href).toMatch(/#validation$/);
});

test("(3) 링크는 새 탭으로 열리고 noopener가 있으며 스크린 리더용 안내가 붙는다", async ({
  page,
}) => {
  await openAnalysis(page, "./");
  const link = page.getByTestId("verified-link");
  await expect(link).toHaveAttribute("target", "_blank");
  expect(await link.getAttribute("rel")).toContain("noopener");
  await expect(link).toContainText("(새 탭에서 열림)");
});

test("(4) 표시에 포커스하면 툴팁 문구가 보인다", async ({ page }) => {
  await openAnalysis(page, "./");
  await page.getByTestId("verified-badge").focus();
  await expect(page.getByRole("tooltip").first()).toContainText(
    "해석해와 OPC Studio 기준 데이터로 결상 계산을 자동 검증합니다.",
  );
  // 광학을 바꿀 수 있으므로 "검증됨"이 말하는 범위를 함께 적는다(D-15, D-18).
  await expect(page.getByRole("tooltip").first()).toContainText(
    "OPC Studio와는 기본 광학 조건에서만 비교합니다.",
  );
});

test("(5) 앱 안에는 검증 표가 없다", async ({ page }) => {
  await openAnalysis(page, "./");
  // 첫 계산이 끝난 화면에서 본다.
  await expect(page.getByTestId("plot-aerial").locator("canvas")).toBeVisible();
  await expect(page.locator("table")).toHaveCount(0);
});

test("(6) 콘솔에 error가 없다", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  page.on("pageerror", (err) => errors.push(String(err)));
  await openAnalysis(page, "./");
  await expect(page.getByTestId("verified-badge")).toBeVisible();
  await expect(page.getByTestId("plot-aerial").locator("canvas")).toBeVisible();
  expect(errors).toEqual([]);
});

test("(7) 범례의 상한이 함께 배포되는 검증 요약의 스캔 최댓값보다 크다", async ({
  page,
}) => {
  await openAnalysis(page, "./");
  // 앱과 같은 기준 주소 아래의 요약 파일. README의 표가 가리키는 값과 같은 파일이다.
  const response = await page.request.get("./validation/summary.json");
  expect(response.status()).toBe(200);
  const summary = (await response.json()) as {
    tests: { id: string; value: number; status: string }[];
  };
  const entry = (id: string) => summary.tests.find((t) => t.id === id);
  const label = page.getByTestId("legend-max-label");
  await expect(label).toBeVisible();
  const ceiling = Number(await label.innerText());
  const scan = entry("preset_scan.max_intensity");
  expect(scan, "요약에 preset_scan.max_intensity가 없다").toBeDefined();
  expect(scan?.value).toBeLessThan(ceiling);
  expect(entry("preset_scan.display_max_headroom")?.status).toBe("pass");
});

test("(8) 조건 패널은 광학에서 바꿀 수 있다고 말하고 입력이 없다", async ({
  page,
}) => {
  await openAnalysis(page, "./");
  const panel = page.getByTestId("conditions-panel");
  await expect(panel).toContainText('"광학"에서 바꿀 수 있습니다.');
  await expect(panel.locator("input, button, [role='slider']")).toHaveCount(0);
});
