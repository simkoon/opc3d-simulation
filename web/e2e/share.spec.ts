import { expect, type Page, test } from "@playwright/test";
import { ko } from "../src/i18n/ko";
import { hold, installHold, release } from "./hold";
import { analysis, openAnalysis } from "./open";

// 링크 공유의 e2e(APP-03): 주소창 동기화, 새 탭과 새로고침의 복원, 링크 복사, 잘못된 링크의 알림.
// 고정 sleep을 쓰지 않는다.

type Probed = Window & {
  __writes: string[];
  __clipboard: string[];
};

let consoleErrors: string[] = [];

test.use({ permissions: ["clipboard-read", "clipboard-write"] });

test.beforeEach(async ({ page }) => {
  consoleErrors = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(String(err)));
  // 주소창에 쓴 것을 모두 적는다.
  await page.addInitScript(() => {
    const w = window as unknown as Probed;
    w.__writes = [];
    const replace = history.replaceState.bind(history);
    history.replaceState = (data, unused, url) => {
      w.__writes.push(String(url));
      replace(data, unused, url);
    };
  });
});

test.afterEach(() => {
  expect(consoleErrors).toEqual([]);
});

const chip = (page: Page) => page.getByTestId("result-status");
const notice = (page: Page) => page.getByTestId("link-notice");
const copyButton = (page: Page) => page.getByTestId("share-copy");
const fallback = (page: Page) => page.getByTestId("share-fallback");

const writes = (page: Page) =>
  page.evaluate(() => (window as unknown as Probed).__writes);

const param = (page: Page, key: string) =>
  new URL(page.url()).searchParams.get(key);

/** 결과가 그려질 때까지 연다. */
async function open(page: Page, search = "") {
  await openAnalysis(page, `./${search}`);
  await expect(page.getByTestId("stat-center")).toHaveText(/\d\.\d{4}/);
  await expect(chip(page)).toHaveAttribute("data-quality", "final");
}

async function commit(page: Page, testId: string, text: string) {
  const input = page.getByTestId(testId);
  await input.fill(text);
  await input.press("Enter");
}

const STAT_IDS = ["stat-min", "stat-max", "stat-center"] as const;

const statTexts = (page: Page) =>
  Promise.all(STAT_IDS.map((id) => page.getByTestId(id).innerText()));

const INPUTS = [
  "control-cd-input",
  "control-sigma_out-input",
  "control-sigma_in-input",
  "control-pole_angle-input",
  "control-na-input",
  "control-defocus-input",
  "control-dose-input",
  "cutline-position-input",
] as const;

const CHECKED = [
  "preset-radio-l_shape",
  "illum-quadrupole",
  "orient-quasar",
] as const;

/** 화면에서 읽은 상태. 입력 값, 통계, 컷라인, 임계선 설명, 고른 항목. */
async function screenState(page: Page) {
  return {
    inputs: await Promise.all(
      INPUTS.map((id) => page.getByTestId(id).inputValue()),
    ),
    stats: await statTexts(page),
    threshold: await page.getByTestId("threshold-explain").innerText(),
    curve: await page.getByTestId("plot-cutline").getAttribute("aria-label"),
    checked: await Promise.all(
      CHECKED.map((id) => page.getByTestId(id).getAttribute("aria-checked")),
    ),
    vertical: await page
      .getByTestId("cutline-vertical")
      .getAttribute("data-state"),
    view: await page.getByTestId("view-full").getAttribute("data-state"),
    cutValue: await page
      .getByTestId("cutline-handle")
      .getAttribute("aria-valuenow"),
  };
}

/** 링크에 담기는 것을 모두 기본값이 아니게 바꾼다. */
async function changeEverything(page: Page) {
  await page.getByTestId("preset-radio-l_shape").click();
  await expect(page.getByTestId("control-pitch-input")).toHaveCount(0);
  await page.getByTestId("illum-quadrupole").click();
  await page.getByTestId("orient-quasar").click();
  await commit(page, "control-cd-input", "72");
  await commit(page, "control-sigma_out-input", "0.85");
  await commit(page, "control-sigma_in-input", "0.55");
  await commit(page, "control-pole_angle-input", "40");
  await commit(page, "control-na-input", "1.2");
  await commit(page, "control-defocus-input", "-60");
  await commit(page, "control-dose-input", "1.15");
  await page.getByTestId("cutline-vertical").click();
  // 칸의 글자가 새 방향의 값으로 바뀌기 전에 입력하면 옛 글자에 이어 붙을 수 있다.
  await expect(page.getByTestId("cutline-position-input")).toHaveValue("0");
  await commit(page, "cutline-position-input", "-130");
  await page.getByTestId("view-full").click();
  await expect(chip(page)).toHaveAttribute("data-quality", "final");
  await expect(chip(page)).toHaveText(ko["status.final"]);
  await expect.poll(() => param(page, "view")).toBe("full");
  await expect.poll(() => param(page, "dose")).toBe("1.15");
  await expect.poll(() => param(page, "cut")).toBe("v:-130");
  // 상태 칩은 계산의 것이라 뒤따르는 컷라인 읽기를 기다리지 않는다. 표시 영역을 바꾼 뒤의 답에는
  // 새 창의 컨투어도 실려 조금 늦다. 그래프가 방금 놓은 선을 타일 전체로 그릴 때까지 기다린다. 옛
  // 관심 영역의 표본은 전체 보기에서 가로 35%부터 시작한다.
  await expect(page.getByTestId("plot-cutline")).toHaveAttribute(
    "aria-label",
    /x = −130 nm/,
  );
  await expect(
    page.getByTestId("cutline-curve").locator("polyline").first(),
  ).toHaveAttribute("points", /^0,/);
}

/** 링크 복사를 눌러 클립보드의 글자를 읽는다. */
async function copyLink(page: Page): Promise<string> {
  await copyButton(page).click();
  await expect(copyButton(page)).toContainText(ko["share.copied"]);
  return page.evaluate(() => navigator.clipboard.readText());
}

test("(1) 복사한 주소를 새 탭에서 열면 같은 화면이다", async ({
  page,
  context,
}) => {
  await open(page);
  await changeEverything(page);
  const before = await screenState(page);
  const link = await copyLink(page);
  const url = new URL(link);
  // 저장소 경로 아래에 있어도 주소의 경로를 그대로 쓴다.
  expect(url.pathname).toBe(new URL(page.url()).pathname);
  expect(url.origin).toBe(new URL(page.url()).origin);
  expect(Object.fromEntries(url.searchParams)).toEqual({
    v: "1",
    p: "l_shape",
    cd: "72",
    src: "quasar",
    sin: "0.55",
    sout: "0.85",
    pole: "40",
    na: "1.2",
    z: "-60",
    dose: "1.15",
    diff: "5",
    cut: "v:-130",
    view: "full",
    screen: "2d",
  });

  const other = await context.newPage();
  other.on("pageerror", (err) => consoleErrors.push(String(err)));
  other.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  await other.goto(link);
  await expect(other.getByTestId("stat-center")).toHaveText(before.stats[2]);
  await expect(chip(other)).toHaveAttribute("data-quality", "final");
  await expect.poll(() => screenState(other)).toEqual(before);
  await expect(notice(other)).toHaveCount(0);
  await other.close();
});

test("(2) 주소창이 따라 바뀌고 새로고침해도 같으며 뒤로 가기 기록이 늘지 않는다", async ({
  page,
}) => {
  await open(page);
  await expect.poll(() => param(page, "p")).toBe("dense_ls");
  const length = await page.evaluate(() => history.length);
  await changeEverything(page);
  const before = await screenState(page);
  await page.reload();
  await expect(page.getByTestId("stat-center")).toHaveText(before.stats[2]);
  await expect.poll(() => screenState(page)).toEqual(before);
  expect(await page.evaluate(() => history.length)).toBe(length);
});

test("(2b) 막 바꾼 값도 다른 페이지로 갔다가 돌아오면 주소에 있다", async ({
  page,
}) => {
  // 간격(500 ms)이 끝나기를 기다리는 쓰기가 스스로 나가지 않게 한다.
  await page.addInitScript(() => {
    const real = window.setTimeout.bind(window);
    window.setTimeout = ((run: () => void, ms = 0) =>
      ms > 200 && ms <= 500 ? 0 : real(run, ms)) as typeof window.setTimeout;
  });
  await open(page);
  await expect.poll(() => param(page, "p")).toBe("dense_ls");
  for (const na of ["1.3", "1.2"]) {
    const before = await page.getByTestId("stat-center").innerText();
    await commit(page, "control-na-input", na);
    await expect(page.getByTestId("stat-center")).not.toHaveText(before);
  }
  await page.goto("about:blank");
  await page.goBack();
  expect(param(page, "na")).toBe("1.2");
});

test("(3) 끄는 동안에는 주소를 쓰지 않고 놓은 뒤의 최종 결과에서 쓴다", async ({
  page,
}) => {
  await open(page, "?p=l_shape");
  await expect.poll(() => param(page, "na")).toBe("1.35");
  const count = (await writes(page)).length;
  const slider = page.getByTestId("control-na-slider");
  const thumb = slider.getByRole("slider");
  const track = await slider.boundingBox();
  const knob = await thumb.boundingBox();
  if (!track || !knob) throw new Error("NA 슬라이더의 위치를 읽지 못했다");
  const y = knob.y + knob.height / 2;
  let x = knob.x + knob.width / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let i = 0; i < 8; i += 1) {
    x -= track.width * 0.02;
    await page.mouse.move(x, y);
  }
  await expect(chip(page)).toHaveAttribute("data-quality", "preview");
  expect((await writes(page)).length).toBe(count);
  await page.mouse.up();
  await expect(chip(page)).toHaveAttribute("data-quality", "final");
  const na = await page.getByTestId("control-na-input").inputValue();
  await expect.poll(() => Number(param(page, "na"))).toBe(Number(na));
});

test("(4) replaceState가 예외를 던져도 앱이 멈추지 않는다", async ({
  page,
}) => {
  await page.addInitScript(() => {
    history.replaceState = () => {
      throw new DOMException("too many calls", "SecurityError");
    };
  });
  await open(page);
  const before = await statTexts(page);
  await commit(page, "control-cd-input", "70");
  await expect.poll(() => statTexts(page)).not.toEqual(before);
  await commit(page, "control-cd-input", "60");
  await expect.poll(() => statTexts(page)).toEqual(before);
});

test.describe("잘못된 링크", () => {
  /** 기본 화면의 통계 */
  async function defaultStats(page: Page) {
    await open(page);
    return statTexts(page);
  }

  async function expectAlive(page: Page) {
    await expect(page.getByTestId("engine-error")).toHaveCount(0);
  }

  for (const [name, search, key] of [
    ["읽을 수 없는 링크", "?v=1&p=nope&cd=70", "link.unreadable"],
    ["새 형식", "?v=99&p=dense_ls&cd=70", "link.newer"],
  ] as const) {
    test(`(5) ${name}: 기본값으로 계산하고 값을 바꾸기 전까지 주소를 두어 둔다`, async ({
      page,
    }) => {
      const want = await defaultStats(page);
      await open(page, search);
      await expect(notice(page)).toContainText(ko[key]);
      await expect(notice(page).getByRole("status")).toHaveText(ko[key]);
      expect(await statTexts(page)).toEqual(want);
      expect(await writes(page)).toEqual([]);
      // 연 주소는 2D 도우미를 거친 것이다.
      const opened = new URL(analysis(`./${search}`), page.url()).search;
      expect(new URL(page.url()).search).toBe(opened);
      await expectAlive(page);
      // 새로고침해도 같은 안내다.
      await page.reload();
      await expect(notice(page)).toContainText(ko[key]);
      await commit(page, "control-cd-input", "70");
      // 링크에도 cd=70이 있어 그 값으로는 기다릴 수 없다. 주소가 다시 쓰이기를 기다린다.
      await expect.poll(() => new URL(page.url()).search).not.toBe(opened);
      expect(param(page, "v")).toBe("1");
      expect(param(page, "p")).toBe("dense_ls");
      expect(param(page, "cd")).toBe("70");
      // 알림은 닫을 때까지 남는다.
      await expect(notice(page)).toBeVisible();
      await page.getByRole("button", { name: ko["notice.close"] }).click();
      await expect(notice(page)).toHaveCount(0);
    });
  }

  test("(6) 범위 밖 값: 고치지 않고 계산되지 않음과 이유를 보인다", async ({
    page,
  }) => {
    await openAnalysis(page, "./?v=1&p=dense_ls&na=2");
    await expect(notice(page)).toContainText(ko["link.invalid"]);
    await expect(page.getByTestId("control-na-input")).toHaveValue("2.00");
    await expect(page.getByTestId("control-na-error")).toBeVisible();
    const aerial = page.getByTestId("plot-aerial").locator("..");
    await expect(aerial).toContainText(ko["empty.heading"]);
    await expect(chip(page)).toHaveText(ko["status.not_computed"]);
    await expectAlive(page);
    expect(await writes(page)).toEqual([]);
    await expect(copyButton(page)).toHaveAttribute("aria-disabled", "true");
    // 값을 고치면 계산되고 주소가 따라온다.
    await commit(page, "control-na-input", "1.2");
    await expect(page.getByTestId("stat-center")).toHaveText(/\d\.\d{4}/);
    await expect.poll(() => param(page, "na")).toBe("1.2");
  });

  test("(7) 기본값으로 열기를 누르면 기본값으로 계산하고 알림이 닫힌다", async ({
    page,
  }) => {
    const want = await defaultStats(page);
    await openAnalysis(page, "./?p=l_shape&na=2&cut=v:10&view=full");
    await expect(notice(page)).toContainText(ko["link.invalid"]);
    const button = page.getByTestId("link-open-default");
    await expect(button).toHaveText(ko["link.open_default"]);
    await button.click();
    await expect(notice(page)).toHaveCount(0);
    await expect.poll(() => statTexts(page)).toEqual(want);
    await expect(page.getByTestId("preset-radio-dense_ls")).toBeChecked();
    await expect(page.getByTestId("control-na-input")).toHaveValue("1.35");
    await expect(page.getByTestId("view-roi")).toHaveAttribute(
      "data-state",
      "on",
    );
    await expect.poll(() => param(page, "na")).toBe("1.35");
  });

  test("(7b) 알림의 버튼을 키보드로 누르면 포커스가 바로 다음 묶음의 제목으로 간다", async ({
    page,
  }) => {
    const title = page.locator("#preset-title");
    await openAnalysis(page, "./?p=nope");
    await expect(notice(page)).toBeVisible();
    await page.getByRole("button", { name: ko["notice.close"] }).focus();
    await page.keyboard.press("Enter");
    await expect(notice(page)).toHaveCount(0);
    await expect(title).toBeFocused();
    // 이어서 Tab을 누르면 알림 다음에 있던 패턴 선택이다.
    await page.keyboard.press("Tab");
    await expect(page.getByTestId("preset-radio-dense_ls")).toBeFocused();

    await openAnalysis(page, "./?na=2");
    const button = page.getByTestId("link-open-default");
    await expect(button).toBeVisible();
    await button.focus();
    await page.keyboard.press("Enter");
    await expect(notice(page)).toHaveCount(0);
    await expect(title).toBeFocused();
  });

  test("(7c) 알림의 버튼에 포커스가 없었으면 옮기지 않는다", async ({
    page,
  }) => {
    await openAnalysis(page, "./?p=nope");
    await expect(notice(page)).toBeVisible();
    const input = page.getByTestId("control-cd-input");
    await input.focus();
    // 눌러도 포커스를 받지 않는 브라우저(Safari)와 같다.
    await page
      .getByRole("button", { name: ko["notice.close"] })
      .evaluate((b) => (b as HTMLButtonElement).click());
    await expect(notice(page)).toHaveCount(0);
    await expect(input).toBeFocused();
  });

  test("(8) 모르는 항목: 빼고 나머지 값으로 계산하며 항목은 주소에 남는다", async ({
    page,
  }) => {
    await open(page, "?v=1&p=dense_ls&na=1.2&foo=1");
    await expect(notice(page)).toContainText(ko["link.ignored"]);
    await expect(page.getByTestId("control-na-input")).toHaveValue("1.20");
    await expect(page.getByTestId("link-open-default")).toHaveCount(0);
    await expect.poll(() => param(page, "cd")).toBe("60");
    expect(param(page, "foo")).toBe("1");
    await expectAlive(page);
  });

  test("(8b) 추적용 항목만 있던 주소는 새로고침해도 알림이 없고 항목이 남지 않는다", async ({
    page,
  }) => {
    await open(page, "?utm_source=linkedin&fbclid=x");
    await expect.poll(() => param(page, "p")).toBe("dense_ls");
    expect(param(page, "utm_source")).toBeNull();
    expect(param(page, "fbclid")).toBeNull();
    await page.reload();
    await expect(page.getByTestId("stat-center")).toHaveText(/\d\.\d{4}/);
    await expect(notice(page)).toHaveCount(0);
    // 값이 담긴 링크에 붙어 와도 알리지 않는다.
    await open(page, "?v=1&p=dense_ls&na=1.2&gclid=x");
    await expect(page.getByTestId("control-na-input")).toHaveValue("1.20");
    await expect(notice(page)).toHaveCount(0);
    await expect.poll(() => param(page, "cd")).toBe("60");
    expect(param(page, "gclid")).toBeNull();
  });

  test("(9) 네 경우의 문구가 서로 다르다", () => {
    const texts = [
      ko["link.unreadable"],
      ko["link.newer"],
      ko["link.invalid"],
      ko["link.ignored"],
    ];
    expect(new Set(texts).size).toBe(4);
  });

  test("(10) 주소의 글자는 문서 어디에도 나타나지 않는다", async ({ page }) => {
    let dialogs = 0;
    page.on("dialog", (d) => {
      dialogs += 1;
      void d.dismiss();
    });
    const tag = "<img src=x onerror=alert('zzq')>";
    const value = encodeURIComponent(tag);
    for (const search of [
      `?p=${value}`,
      `?src=${value}`,
      `?cd=${value}`,
      `?cut=${value}&view=${value}`,
      `?cd=60&${value}=${value}`,
    ]) {
      await openAnalysis(page, `./${search}`);
      await expect(notice(page), search).toBeVisible();
      // cd가 태그인 링크만 계산되지 않는다.
      await expect(chip(page)).toHaveText(
        search.startsWith("?cd=<") || search.startsWith("?cd=%3C")
          ? ko["status.not_computed"]
          : ko["status.final"],
      );
      const found = await page.evaluate(() => ({
        html: document.body.innerHTML.includes("zzq"),
        images: document.querySelectorAll("img").length,
        values: [...document.querySelectorAll("input")].some((i) =>
          i.value.includes("zzq"),
        ),
      }));
      expect(found, search).toEqual({
        html: false,
        images: 0,
        values: false,
      });
      // 복사한 주소에도 실리지 않는다.
      if ((await copyButton(page).getAttribute("aria-disabled")) !== "true") {
        expect(await copyLink(page)).not.toContain("zzq");
      }
    }
    expect(dialogs).toBe(0);
  });
});

/** 화면 낭독기용 live 영역에 새로 들어온 글자를 적는다. 돌려주는 함수는 지금까지의 기록이다. */
async function watchAdditions(page: Page) {
  await page.evaluate(() => {
    const region = document.querySelector("p.sr-only[aria-live]");
    if (!region) throw new Error("live 영역이 없다");
    const log: string[] = [];
    (window as unknown as { __added: string[] }).__added = log;
    new MutationObserver((records) => {
      for (const r of records) {
        if (r.type === "characterData") log.push(r.target.textContent ?? "");
        for (const node of r.addedNodes) log.push(node.textContent ?? "");
      }
    }).observe(region, {
      childList: true,
      characterData: true,
      subtree: true,
    });
  });
  return () =>
    page.evaluate(() => (window as unknown as { __added: string[] }).__added);
}

test.describe("링크 복사", () => {
  test("(11) 2초 동안 복사했다고 알리고, 완료 문장은 다시 읽히지 않는다", async ({
    page,
  }) => {
    await open(page);
    const live = page.locator("p.sr-only[aria-live]");
    await expect(live).toHaveText(ko["status.done_sr"]);
    await expect(copyButton(page)).toHaveText(ko["share.copy"]);
    const width = (await copyButton(page).boundingBox())?.width;
    expect(width).toBe(112);
    const added = await watchAdditions(page);
    await copyButton(page).click();
    await expect(copyButton(page)).toHaveText(ko["share.copied"]);
    expect((await copyButton(page).boundingBox())?.width).toBe(112);
    await expect(live).toContainText(ko["share.copied_sr"]);
    await expect(copyButton(page)).toHaveText(ko["share.copy"]);
    await expect(live).toHaveText(ko["status.done_sr"]);
    expect(await added()).toEqual([ko["share.copied_sr"]]);
    await expect(fallback(page)).toHaveCount(0);
  });

  test("(11b) 계산을 기다리는 동안 누르면 그 값의 결과를 보고 복사하거나 막는다", async ({
    page,
  }) => {
    await installHold(page);
    await page.addInitScript(() => {
      const w = window as unknown as Probed;
      w.__clipboard = [];
      navigator.clipboard.writeText = async (text) => {
        w.__clipboard.push(text);
      };
    });
    const copied = () =>
      page.evaluate(() => (window as unknown as Probed).__clipboard);
    await open(page);

    // 화면에는 아직 위반이 없지만 넣은 값은 계산할 수 없다.
    await hold(page);
    await commit(page, "control-na-input", "2");
    await copyButton(page).click();
    await release(page);
    await expect(fallback(page)).toContainText(ko["share.unavailable"]);
    expect(await copied()).toEqual([]);
    await page.keyboard.press("Escape");

    // 화면에는 아직 위반이 남았지만 고친 값은 계산할 수 있다.
    await hold(page);
    await commit(page, "control-na-input", "1.2");
    await copyButton(page).click({ force: true });
    await release(page);
    await expect(copyButton(page)).toHaveText(ko["share.copied"]);
    await expect(fallback(page)).toHaveCount(0);
    const [link] = await copied();
    expect(new URL(link).searchParams.get("na")).toBe("1.2");
  });

  test("(12) 검증됨 앞에 있고, 주소창의 해시와 모르는 항목은 복사하지 않는다", async ({
    page,
  }) => {
    await open(page, "?cd=70&utm=1#section");
    const copy = await copyButton(page).boundingBox();
    const verified = await page.getByTestId("verified-badge").boundingBox();
    if (!copy || !verified) throw new Error("헤더의 위치를 읽지 못했다");
    expect(copy.x + copy.width).toBeLessThanOrEqual(verified.x);
    await expect.poll(() => param(page, "p")).toBe("dense_ls");
    // 주소창에는 남는다.
    expect(param(page, "utm")).toBe("1");
    expect(new URL(page.url()).hash).toBe("#section");
    const link = new URL(await copyLink(page));
    expect(link.hash).toBe("");
    expect(link.searchParams.has("utm")).toBe(false);
    expect(link.searchParams.get("cd")).toBe("70");
  });

  test("(13) 클립보드가 거부되면 주소가 선택된 상자가 열리고 Esc로 닫는다", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      navigator.clipboard.writeText = () =>
        Promise.reject(new DOMException("denied", "NotAllowedError"));
    });
    await open(page);
    await copyButton(page).click();
    await expect(fallback(page)).toContainText(ko["share.failed"]);
    const input = fallback(page).getByRole("textbox", {
      name: ko["share.url_aria"],
    });
    await expect(input).toBeFocused();
    await expect(input).toHaveAttribute("readonly", "");
    await expect(input).toHaveAccessibleDescription(ko["share.failed"]);
    const value = await input.inputValue();
    expect(value).toContain("?v=1&p=dense_ls&pitch=120");
    expect(value.startsWith(new URL(page.url()).origin)).toBe(true);
    expect(
      await input.evaluate((el) => {
        const i = el as HTMLInputElement;
        return [i.selectionStart, i.selectionEnd, i.value.length];
      }),
    ).toEqual([0, value.length, value.length]);
    await page.keyboard.press("Escape");
    await expect(fallback(page)).toHaveCount(0);
    await expect(copyButton(page)).toBeFocused();

    // 바깥을 눌러도 닫힌다.
    await copyButton(page).click();
    await expect(fallback(page)).toBeVisible();
    await page.getByTestId("app-title").click();
    await expect(fallback(page)).toHaveCount(0);
    await expect(copyButton(page)).toBeFocused();
  });

  test("(14) 계산할 수 없는 값이 있으면 복사하지 않고 이유를 말한다", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const w = window as unknown as Probed;
      w.__clipboard = [];
      navigator.clipboard.writeText = (text: string) => {
        w.__clipboard.push(text);
        return Promise.resolve();
      };
    });
    await open(page);
    await commit(page, "control-na-input", "2");
    await expect(copyButton(page)).toHaveAttribute("aria-disabled", "true");
    await copyButton(page).focus();
    await page.keyboard.press("Enter");
    await expect(fallback(page)).toContainText(ko["share.unavailable"]);
    await expect(fallback(page).getByRole("textbox")).toHaveCount(0);
    await expect(page.locator("p.sr-only[aria-live]")).toContainText(
      ko["share.unavailable"],
    );
    await expect(copyButton(page)).toBeFocused();
    expect(
      await page.evaluate(() => (window as unknown as Probed).__clipboard),
    ).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(fallback(page)).toHaveCount(0);
    await expect(copyButton(page)).toBeFocused();
  });
});

test.describe("터치 390px", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });

  test("(15) 알림과 복사 상자가 있어도 가로로 넘치지 않고 누르는 높이가 44px 이상이다", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      navigator.clipboard.writeText = () => Promise.reject(new Error("denied"));
    });
    await openAnalysis(page, "./?na=2");
    await expect(notice(page)).toContainText(ko["link.invalid"]);
    for (const target of [
      copyButton(page),
      page.getByTestId("link-open-default"),
      page.getByRole("button", { name: ko["notice.close"] }),
    ]) {
      expect((await target.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    }
    await openAnalysis(page, "./");
    await expect(page.getByTestId("stat-center")).toHaveText(/\d\.\d{4}/);
    await copyButton(page).click();
    const box = await fallback(page).boundingBox();
    if (!box) throw new Error("상자의 위치를 읽지 못했다");
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(0);
  });
});
