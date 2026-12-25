import { expect, type Page, test } from "@playwright/test";

// 엔진을 불러오지 못한 방문자의 화면과 복구. 요청을 일부러 막으므로 다른 스펙의
// "콘솔에 error가 없다" 검사는 두지 않는다(막힌 요청이 콘솔 오류를 낸다). 화면 상태만 확인한다.

const WORKER_SCRIPT = "**/assets/worker-*.js";
const WASM_FILE = "**/*.wasm";

/** pattern에 맞는 요청을 중단시키고 앱을 연다. 돌려주는 함수는 지금까지 막은 요청 수다. */
async function openBlocked(page: Page, pattern: string): Promise<() => number> {
  let blocked = 0;
  await page.route(pattern, (route) => {
    blocked += 1;
    return route.abort();
  });
  await page.goto("./");
  return () => blocked;
}

async function expectStartFailure(page: Page) {
  const error = page.getByTestId("engine-error");
  await expect(error).toBeVisible();
  await expect(error.getByRole("heading")).toHaveText(
    "계산 엔진을 시작하지 못했습니다",
  );
  await expect(page.getByTestId("engine-retry")).toBeVisible();
  await expect(page.getByText("계산 중 오류가 발생했습니다")).toHaveCount(0);
}

/** 막은 것을 풀고 다시 불러오기를 누르면 오류 화면이 사라지고 결과가 나온다. */
async function retryAndExpectResult(page: Page, pattern: string) {
  await page.unroute(pattern);
  await page.getByTestId("engine-retry").click();
  await expect(page.getByTestId("engine-error")).toHaveCount(0);
  await expect(page.getByTestId("stat-center")).toHaveText(/\d\.\d{4}/);
}

test("(1) 워커 스크립트를 못 받으면 엔진 시작 실패 화면과 다시 불러오기 버튼이 나온다", async ({
  page,
}) => {
  const blocked = await openBlocked(page, WORKER_SCRIPT);
  await expectStartFailure(page);
  // 처음 한 번과 다시 만든 한 번뿐이다. 되풀이해 만들지 않는다.
  expect(blocked()).toBe(2);
});

test("(2) 워커 스크립트를 풀고 다시 불러오기를 누르면 결과가 나온다", async ({
  page,
}) => {
  await openBlocked(page, WORKER_SCRIPT);
  await expectStartFailure(page);
  await retryAndExpectResult(page, WORKER_SCRIPT);
});

test("(3) WASM을 못 받으면 같은 화면이 나오고 다시 불러오기로 복구된다", async ({
  page,
}) => {
  const blocked = await openBlocked(page, WASM_FILE);
  await expectStartFailure(page);
  expect(blocked()).toBeGreaterThan(0);
  await retryAndExpectResult(page, WASM_FILE);
});
