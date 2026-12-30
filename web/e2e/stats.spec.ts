import { expect, type Page, test } from "@playwright/test";
import { openAnalysis } from "./open";

// 통계 세 칸의 순서(최소 <= 패턴 중심 <= 최대)를 실행 중인 앱에서 읽어 확인한다
// (docs/CONVENTIONS.md C-13). 칸의 글자는 소수 4자리다. 반올림은 단조라서 실수에서
// 순서가 맞으면 글자에서도 맞으므로 허용오차 없이 비교한다.

const PRESETS = [
  "dense_ls",
  "iso_line",
  "line_end",
  "contact_array",
  "l_shape",
] as const;
type PresetId = (typeof PRESETS)[number];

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
  expect(consoleErrors).toEqual([]);
});

async function texts(page: Page) {
  const read = async (id: string) =>
    (await page.getByTestId(id).innerText()).trim();
  return {
    min: await read("stat-min"),
    center: await read("stat-center"),
    max: await read("stat-max"),
  };
}

const joined = async (page: Page) => Object.values(await texts(page)).join("|");

/** 통계 글자가 `before`에서 바뀔 때까지 기다린다(고정 sleep 없음). */
async function changedFrom(page: Page, before: string) {
  await expect.poll(() => joined(page)).not.toBe(before);
}

async function selectPreset(page: Page, id: PresetId) {
  const before = await joined(page);
  await page.getByTestId(`preset-radio-${id}`).click();
  await changedFrom(page, before);
}

async function commit(page: Page, field: "pitch" | "cd", text: string) {
  const before = await joined(page);
  await page.getByTestId(`control-${field}-input`).fill(text);
  await page.getByTestId(`control-${field}-input`).press("Enter");
  await changedFrom(page, before);
}

async function expectOrdered(page: Page, scenario: string) {
  const shown = await texts(page);
  const note = `stats-order ${scenario}: 최소 ${shown.min}, 중심 ${shown.center}, 최대 ${shown.max}`;
  expect(Number(shown.min), note).toBeLessThanOrEqual(Number(shown.center));
  expect(Number(shown.center), note).toBeLessThanOrEqual(Number(shown.max));
}

test("(1) 고립 라인 기본값의 통계 세 칸이 서로 맞는다", async ({ page }) => {
  await selectPreset(page, "iso_line");
  await expectOrdered(page, "고립 라인 기본");
});

test("(2) 고립 라인 CD 40, 밀집 L/S 80/40, 접점 배열 160/90의 통계 세 칸이 서로 맞는다", async ({
  page,
}) => {
  await selectPreset(page, "iso_line");
  await commit(page, "cd", "40");
  await expectOrdered(page, "고립 라인 CD 40");

  await selectPreset(page, "dense_ls");
  await commit(page, "cd", "40");
  await commit(page, "pitch", "80");
  await expectOrdered(page, "밀집 L/S 피치 80, CD 40");

  await selectPreset(page, "contact_array");
  await commit(page, "pitch", "160");
  await commit(page, "cd", "90");
  await expectOrdered(page, "접점 배열 피치 160, CD 90");
});

test("(3) 기준점이 극값인 패턴은 그 칸의 글자가 중심 칸과 같다", async ({
  page,
}) => {
  await selectPreset(page, "iso_line");
  const iso = await texts(page);
  expect(iso.min, "고립 라인 기본: 최소와 중심").toBe(iso.center);

  await selectPreset(page, "contact_array");
  await commit(page, "pitch", "160");
  await commit(page, "cd", "90");
  const contact = await texts(page);
  expect(contact.max, "접점 배열 160/90: 최대와 중심").toBe(contact.center);
});

test("(4) 다섯 프리셋의 기본값에서 통계 세 칸이 서로 맞는다", async ({
  page,
}) => {
  for (const id of PRESETS) {
    if (id !== "dense_ls") await selectPreset(page, id);
    await expectOrdered(page, id);
  }
});
