import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as fc from "fast-check";
import { beforeAll, describe, expect, it } from "vitest";
import type { CutPosition, Scenario } from "../compute/types";
import {
  initSync,
  optics_catalog,
  preset_catalog,
  resist_catalog,
} from "../wasm-pkg/litho_wasm.js";
import {
  readNumber,
  readStation,
  readUrl,
  URL_MAX_LENGTH,
  URL_VERSION,
  type UrlCatalog,
  type UrlState,
  writeUrl,
} from "./url";
import { DEFAULT_VIEW, SCREENS, SHOWS, STATIONS } from "./viewState";

// 주소와 화면 상태 사이의 왕복(APP-03). 카탈로그는 손으로 옮겨 적지 않고 코어(WASM)의 것을 쓴다.

const here = dirname(fileURLToPath(import.meta.url));
const wasmPath = resolve(here, "../wasm-pkg/litho_wasm_bg.wasm");

let catalog: UrlCatalog;

beforeAll(() => {
  initSync({ module: readFileSync(wasmPath) });
  catalog = {
    presets: preset_catalog(),
    optics: optics_catalog(),
    resist: resist_catalog().controls,
  };
});

const PRESETS = [
  "dense_ls",
  "iso_line",
  "line_end",
  "contact_array",
  "l_shape",
] as const;
const SHAPES = [
  "conventional",
  "annular",
  "dipole_x",
  "dipole_y",
  "cquad",
  "quasar",
] as const;

const defaults = (): UrlState => ({
  scenario: { preset: "dense_ls" },
  cutline: null,
  viewMode: "roi",
  view: { ...DEFAULT_VIEW },
});

const read = (search: string) => readUrl(search, catalog);

/** -0은 0으로 돌아와도 된다. 그 밖의 숫자는 비트까지 같아야 한다. */
const plusZero = (v: unknown): unknown => {
  if (typeof v === "number") return v === 0 ? 0 : v;
  if (v === null || typeof v !== "object") return v;
  return Object.fromEntries(
    Object.entries(v).map(([key, value]) => [key, plusZero(value)]),
  );
};

/** 범위 안의 임의 실수. 지수 표기가 되는 작은 값과 -0도 범위에 들면 섞는다. */
function within(min: number, max: number): fc.Arbitrary<number> {
  const special = [1e-7, -1e-7, -0, min, max].filter(
    (v) => v >= min && v <= max,
  );
  return fc.oneof(
    { weight: 4, arbitrary: fc.double({ min, max, noNaN: true }) },
    { weight: 1, arbitrary: fc.constantFrom(...special) },
  );
}

/** 카탈로그에서 만든 유효한 상태. 지금 프리셋과 형태에 있는 값을 모두 담는다. */
function anyState(): fc.Arbitrary<UrlState> {
  return fc
    .tuple(
      fc.constantFrom(...catalog.presets),
      fc.constantFrom(...catalog.optics.shapes),
    )
    .chain(([preset, shape]) => {
      const dims = Object.fromEntries(
        preset.controls.map((c) => [`${c.field}_nm`, within(c.min, c.max)]),
      );
      const optics = Object.fromEntries(
        shape.controls.map((c) => [c.field, within(c.min, c.max)]),
      );
      const cutline: fc.Arbitrary<CutPosition | null> = fc.option(
        fc.record({
          orientation: fc.constantFrom(
            "horizontal" as const,
            "vertical" as const,
          ),
          position_nm: within(-2048, 2048),
        }),
      );
      const resist = Object.fromEntries(
        catalog.resist.map((c) => [`${c.field}_nm`, within(c.min, c.max)]),
      );
      return fc
        .record({
          resist: fc.record(resist),
          dims: fc.record(dims),
          optics: fc.record(optics),
          cutline,
          viewMode: fc.constantFrom("roi" as const, "full" as const),
          view: fc.record({
            screen: fc.constantFrom(...SCREENS),
            at: fc.constantFrom(...STATIONS),
            show: fc.constantFrom(...SHOWS),
            section: fc.boolean(),
          }),
        })
        .map((r) => ({
          scenario: {
            preset: preset.id,
            ...r.dims,
            ...r.resist,
            optics: { shape: shape.id, ...r.optics },
          } as Scenario,
          cutline: r.cutline,
          viewMode: r.viewMode,
          view: { ...r.view },
        }));
    });
}

describe("readNumber", () => {
  it("화면의 숫자 규칙에 지수 표기를 더해 읽는다", () => {
    expect(readNumber("120")).toBe(120);
    expect(readNumber("-0.5")).toBe(-0.5);
    expect(readNumber("\u2212100")).toBe(-100);
    expect(readNumber("1e-7")).toBe(1e-7);
    expect(readNumber("1.5E+21")).toBe(1.5e21);
    for (const text of [
      "",
      " ",
      "abc",
      "1e",
      "e5",
      "0x10",
      "Infinity",
      "1 2",
    ]) {
      expect(readNumber(text), text).toBeNaN();
    }
  });

  it("String(n)으로 쓴 유한한 수는 비트까지 같게 돌아온다", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.double({ noNaN: true, noDefaultInfinity: true }),
        async (n) => {
          expect(readNumber(String(n))).toBe(n === 0 ? 0 : n);
        },
      ),
      { numRuns: 1000 },
    );
  });
});

describe("writeUrl", () => {
  it("기본값도 모두 적고 키의 순서가 정해져 있다", () => {
    expect(writeUrl(defaults(), catalog, [])).toBe(
      "?v=1&p=dense_ls&pitch=120&cd=60&src=annular&sin=0.7&sout=0.9&na=1.35&z=0&dose=1&diff=5&view=roi",
    );
    expect(
      writeUrl(
        {
          ...defaults(),
          cutline: { orientation: "horizontal", position_nm: 0 },
        },
        catalog,
        [],
      ),
    ).toContain("&dose=1&diff=5&cut=h:0&view=roi");
    expect(URL_VERSION).toBe(1);
  });

  it("지금 형태와 프리셋에 없는 값은 적지 않는다", () => {
    const query = writeUrl(
      {
        scenario: {
          preset: "iso_line",
          pitch_nm: 200,
          cd_nm: 70,
          gap_nm: 90,
          optics: { shape: "conventional", sigma_in: 0.5, pole_angle: 60 },
        },
        cutline: { orientation: "vertical", position_nm: -12.5 },
        viewMode: "full",
        view: { ...DEFAULT_VIEW },
      },
      catalog,
      [],
    );
    expect(query).toBe(
      "?v=1&p=iso_line&cd=70&src=conventional&sout=0.9&na=1.35&z=0&dose=1&diff=5&cut=v:-12.5&view=full",
    );
  });

  it("2,048자를 넘게 만드는 모르는 항목은 버려 다시 읽을 수 있게 한다", () => {
    const query = writeUrl(defaults(), catalog, [["x", "a".repeat(2040)]]);
    expect(query.length).toBeLessThanOrEqual(URL_MAX_LENGTH);
    expect(read(query).status).toBe("ok");
  });
});

describe("확산 길이(diff)", () => {
  it("없으면 시나리오에 두지 않고, 있으면 그 숫자를 읽는다", () => {
    expect(read("?cd=70").state.scenario).not.toHaveProperty("diffusion_nm");
    const link = read("?diff=20");
    expect(link.status).toBe("ok");
    expect(link.state.scenario.diffusion_nm).toBe(20);
  });

  it("범위 밖의 값과 숫자가 아닌 값은 그대로 넘겨 코어가 거른다", () => {
    expect(read("?diff=999").state.scenario.diffusion_nm).toBe(999);
    expect(read("?diff=abc").state.scenario.diffusion_nm).toBeNaN();
  });

  it("광학 키 뒤, cut 앞에 쓰고 값이 없으면 코어의 기본값을 적는다", () => {
    const state: UrlState = {
      ...defaults(),
      scenario: { preset: "dense_ls", diffusion_nm: 20 },
      cutline: { orientation: "horizontal", position_nm: 0 },
    };
    expect(writeUrl(state, catalog, [])).toContain(
      "&dose=1&diff=20&cut=h:0&view=roi",
    );
  });
});

describe("readUrl", () => {
  it("아는 키가 하나도 없으면 none이다", () => {
    for (const search of ["", "?", "?utm_source=x&foo=1"]) {
      const link = read(search);
      expect(link.status, search).toBe("none");
      expect(link.state).toEqual(defaults());
      // 앱이 쓴 주소를 다시 열었을 때 빼고 열었다고 알리지 않게 한다.
      expect(link.extra, search).toEqual([]);
      const again = read(writeUrl(link.state, catalog, link.extra));
      expect(again.status, search).toBe("ok");
    }
  });

  it("추적용 키는 알리지 않고 다시 적지도 않는다", () => {
    for (const key of [
      "utm_source",
      "utm_campaign",
      "fbclid",
      "gclid",
      "msclkid",
    ]) {
      const link = read(`?cd=70&${key}=x`);
      expect(link.status, key).toBe("ok");
      expect(link.extra, key).toEqual([]);
      expect(link.state.scenario.cd_nm).toBe(70);
    }
    // 다른 모르는 키가 있으면 알리고, 그 키만 남긴다.
    const link = read("?cd=70&fbclid=x&foo=1");
    expect(link.status).toBe("ignored");
    expect(link.extra).toEqual([["foo", "1"]]);
    // 비슷한 이름은 추적용 키가 아니다.
    for (const key of ["utm", "Fbclid"]) {
      expect(read(`?cd=70&${key}=x`).status, key).toBe("ignored");
    }
  });

  it("빠진 키는 코어의 기본값에 맡기고 ok다", () => {
    expect(read("?cd=70")).toEqual({
      state: {
        ...defaults(),
        scenario: { preset: "dense_ls", cd_nm: 70 },
      },
      status: "ok",
      extra: [],
    });
    expect(read("?v=1&p=l_shape").state.scenario).toEqual({
      preset: "l_shape",
    });
  });

  it("같은 키가 두 번 나오면 첫 값을 쓴다", () => {
    const link = read("?cd=70&cd=80&p=iso_line&p=nope");
    expect(link.status).toBe("ok");
    expect(link.state.scenario).toEqual({ preset: "iso_line", cd_nm: 70 });
  });

  it("읽을 수 없는 숫자는 NaN으로, 범위 밖 값은 그대로 넘긴다", () => {
    const link = read("?cd=abc&pitch=&na=2&z=-9999");
    expect(link.status).toBe("ok");
    expect(link.state.scenario.cd_nm).toBeNaN();
    expect(link.state.scenario.pitch_nm).toBeNaN();
    expect(link.state.scenario.optics).toEqual({ na: 2, defocus: -9999 });
  });

  it("NaN은 빈 값으로 적혀 다시 NaN으로 읽힌다", () => {
    const state: UrlState = {
      ...defaults(),
      scenario: { preset: "dense_ls", cd_nm: Number.NaN },
    };
    const query = writeUrl(state, catalog, []);
    expect(query).toContain("&cd=&");
    expect(read(query).state.scenario.cd_nm).toBeNaN();
  });

  it("지금 프리셋과 형태에 없는 아는 키는 조용히 뺀다", () => {
    const link = read("?p=iso_line&pitch=200&gap=90&src=conventional&sin=0.5");
    expect(link.status).toBe("ok");
    expect(link.state.scenario).toEqual({
      preset: "iso_line",
      optics: { shape: "conventional" },
    });
  });

  it("모르는 키와 읽을 수 없는 cut, view는 ignored이고 그것만 뺀다", () => {
    for (const bad of [
      "foo=1",
      "sources=99999",
      "grid=4096",
      "quality=preview",
      "cut=h",
      "cut=d:3",
      "cut=h:abc",
      "cut=h:1e999",
      "view=tile",
    ]) {
      const link = read(`?cd=70&${bad}`);
      expect(link.status, bad).toBe("ignored");
      expect(link.state, bad).toEqual({
        ...defaults(),
        scenario: { preset: "dense_ls", cd_nm: 70 },
      });
    }
  });

  it("모르는 키는 다시 쓴 주소에 남는다", () => {
    const link = read("?cd=70&foo=1&bar=a%20b&foo=2");
    const query = writeUrl(link.state, catalog, link.extra);
    const params = new URLSearchParams(query);
    expect(params.getAll("foo")).toEqual(["1", "2"]);
    expect(params.get("bar")).toBe("a b");
    expect(params.get("cd")).toBe("70");
  });

  it("모르는 프리셋·형태, 읽을 수 없는 v, 너무 긴 글자는 unreadable이고 기본값이다", () => {
    for (const search of [
      "?p=nope",
      "?p=",
      "?p=DENSE_LS&cd=70",
      "?src=laser&cd=70",
      "?src=",
      "?v=abc&cd=70",
      "?v=&cd=70",
      "?v=0",
      "?v=-1",
      "?v=1.5",
      `?cd=70&x=${"a".repeat(URL_MAX_LENGTH)}`,
    ]) {
      expect(read(search), search.slice(0, 40)).toEqual({
        state: defaults(),
        status: "unreadable",
        extra: [],
      });
    }
  });

  it("1보다 큰 v는 newer이고 모르는 이름이 있어도 기본값으로 연다", () => {
    for (const search of ["?v=99", "?v=2&p=nope&cd=70", "?v=1e3"]) {
      expect(read(search), search).toEqual({
        state: defaults(),
        status: "newer",
        extra: [],
      });
    }
  });
});

describe("속성", () => {
  it("유효한 모든 상태가 writeUrl, readUrl을 지나 그대로 돌아온다", async () => {
    await fc.assert(
      fc.asyncProperty(anyState(), async (state) => {
        const query = writeUrl(state, catalog, []);
        const link = read(query);
        expect(link.status).toBe("ok");
        expect(link.extra).toEqual([]);
        expect(plusZero(link.state)).toStrictEqual(plusZero(state));
        expect(writeUrl(link.state, catalog, link.extra)).toBe(query);
      }),
      { numRuns: 1000 },
    );
  });

  const key = fc.constantFrom(
    "v",
    "p",
    "pitch",
    "cd",
    "gap",
    "src",
    "sin",
    "sout",
    "pole",
    "na",
    "z",
    "dose",
    "diff",
    "cut",
    "view",
    "screen",
    "at",
    "show",
    "sec",
    "foo",
  );
  const value = fc.oneof(
    fc.string({ unit: "binary", maxLength: 40 }),
    fc.constantFrom(
      ...PRESETS,
      ...SHAPES,
      "1",
      "2",
      "h:0",
      "v:1e999",
      "full",
      "2d",
      "3d",
      "pattern",
      "resist",
      "__proto__",
      "constructor",
      "toString",
      "<img src=x onerror=alert(1)>",
      "%",
      "%zz",
    ),
  );
  const search = fc.oneof(
    fc.string({ unit: "binary", maxLength: 80 }),
    fc.string({ unit: "binary", maxLength: 80 }).map((s) => `?${s}`),
    fc
      .array(fc.tuple(key, value), { maxLength: 16 })
      .map((pairs) => `?${new URLSearchParams(pairs)}`),
    fc
      .array(fc.tuple(key, value), { maxLength: 16 })
      .map((pairs) => `?${pairs.map(([k, v]) => `${k}=${v}`).join("&")}`),
  );

  it("어떤 글자가 와도 예외가 없고 이름은 늘 카탈로그의 것이다", async () => {
    await fc.assert(
      fc.asyncProperty(search, async (text) => {
        const { state, status } = read(text);
        const { scenario, cutline, viewMode, view } = state;
        expect(SCREENS).toContain(view.screen);
        expect(STATIONS).toContain(view.at);
        expect(SHOWS).toContain(view.show);
        expect(typeof view.section).toBe("boolean");
        expect(PRESETS).toContain(scenario.preset);
        const { shape, ...numbers } = scenario.optics ?? {};
        if (shape !== undefined) expect(SHAPES).toContain(shape);
        const { preset: _, optics: __, ...dims } = scenario;
        for (const n of [...Object.values(dims), ...Object.values(numbers)]) {
          expect(typeof n).toBe("number");
        }
        expect(["roi", "full"]).toContain(viewMode);
        if (cutline) {
          expect(["horizontal", "vertical"]).toContain(cutline.orientation);
          expect(Number.isFinite(cutline.position_nm)).toBe(true);
        }
        if (status === "unreadable" || status === "newer") {
          // screen만은 읽을 수 없는 링크에서도 읽는다.
          expect(state).toEqual({
            ...defaults(),
            view: { ...DEFAULT_VIEW, screen: view.screen },
          });
        }
      }),
      { numRuns: 1000 },
    );
  });
});

describe("readStation", () => {
  it("카탈로그 없이 고정 목록의 at만 읽는다", () => {
    expect(readStation("?at=pattern")).toBe("pattern");
    expect(readStation("?v=1&p=l_shape&at=wafer")).toBe("wafer");
    expect(readStation("")).toBeNull();
    expect(readStation("?at=moon")).toBeNull();
  });

  it("새 형식이거나 읽을 수 없는 버전, 너무 긴 링크는 읽지 않는다", () => {
    expect(readStation("?v=99&at=pattern")).toBeNull();
    expect(readStation("?v=x&at=pattern")).toBeNull();
    expect(readStation(`?at=pattern&x=${"a".repeat(3000)}`)).toBeNull();
  });
});

describe("보기 키 (screen, at, show, sec)", () => {
  it("키가 없으면 3D의 장비 전체, 빛의 세기, 단면 없음이다", () => {
    expect(read("").state.view).toEqual(DEFAULT_VIEW);
    expect(read("?v=1&p=l_shape&na=1.2").state.view).toEqual(DEFAULT_VIEW);
  });

  it("허용 값을 읽는다", () => {
    const link = read("?screen=2d&at=pattern&show=resist&sec=1");
    expect(link.status).toBe("ok");
    expect(link.state.view).toEqual({
      screen: "2d",
      at: "pattern",
      show: "resist",
      section: true,
    });
    expect(read("?screen=3d&sec=0").status).toBe("ok");
  });

  it.each(["screen=xx", "at=moon", "show=x", "sec=2", "at=__proto__"])(
    "%s: 기본값이 되고 ignored다",
    (bad) => {
      const link = read(`?cd=70&${bad}`);
      expect(link.status).toBe("ignored");
      expect(link.state.view).toEqual(DEFAULT_VIEW);
      expect(link.state.scenario).toEqual({ preset: "dense_ls", cd_nm: 70 });
      expect(link.extra).toEqual([]);
    },
  );

  it.each([
    ["?v=1&p=nope&cd=70&at=wafer", "unreadable"],
    ["?v=99&p=dense_ls&cd=70&at=wafer", "newer"],
  ] as const)("%s: screen만은 읽는다", (search, status) => {
    const link = read(`${search}&screen=2d`);
    expect(link.status).toBe(status);
    expect(link.state).toEqual({
      ...defaults(),
      view: { ...DEFAULT_VIEW, screen: "2d" },
    });
    expect(read(search).state.view).toEqual(DEFAULT_VIEW);
  });

  it("길이 제한을 넘은 주소는 screen도 읽지 않는다", () => {
    const link = read(`?screen=2d&x=${"a".repeat(URL_MAX_LENGTH)}`);
    expect(link.status).toBe("unreadable");
    expect(link.state.view).toEqual(DEFAULT_VIEW);
  });

  it.each(["?screen=2d", "?utm_source=x&screen=2d"])(
    "%s: ok이고 값은 맨 주소와 같다",
    (search) => {
      const link = read(search);
      expect(link.status).toBe("ok");
      expect(link.extra).toEqual([]);
      expect(link.state).toEqual({
        ...read("").state,
        view: { ...DEFAULT_VIEW, screen: "2d" },
      });
    },
  );

  it("기본값이 아닌 것만 view 뒤에 screen, at, show, sec 순서로 쓴다", () => {
    const state: UrlState = {
      ...defaults(),
      view: { screen: "2d", at: "pattern", show: "resist", section: true },
    };
    expect(writeUrl(state, catalog, [["foo", "1"]])).toContain(
      "&view=roi&screen=2d&at=pattern&show=resist&sec=1&foo=1",
    );
    const plain = writeUrl(defaults(), catalog, []);
    for (const key of ["screen", "at", "show", "sec"]) {
      expect(new URLSearchParams(plain).has(key), key).toBe(false);
    }
  });

  it("읽고 다시 써도 같은 값이 나온다", () => {
    const link = read("?at=pattern&show=resist&sec=1&diff=20&screen=2d");
    const params = new URLSearchParams(
      writeUrl(link.state, catalog, link.extra),
    );
    expect(params.get("screen")).toBe("2d");
    expect(params.get("at")).toBe("pattern");
    expect(params.get("show")).toBe("resist");
    expect(params.get("sec")).toBe("1");
    expect(params.get("diff")).toBe("20");
  });
});
