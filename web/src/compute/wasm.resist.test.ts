import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { contourMessage } from "../i18n/resist";
import { t } from "../i18n/t";
import { computeView, type ViewMode } from "../render/view";
import {
  compute,
  initSync,
  preset_catalog,
  resist,
  resist_catalog,
  resist_cutline,
  sample_aerial,
  sample_resist,
} from "../wasm-pkg/litho_wasm.js";
import type {
  ComputeResult,
  Meta,
  PresetId,
  PresetInfo,
  ResistState,
  Scenario,
} from "./types";

// WASM 경계의 모양을 잠근다(T-02.1-14). 점과 오프셋 배열은 화면에서 SVG path가 되므로 오프셋이 점
// 배열 밖을 가리키지 않아야 한다. 같은 파일에서 프리셋마다 관심 영역의 컨투어 시간을 재서
// wasm_contour_timing.json에 남긴다(RESEARCH A7). 시간에는 단정을 걸지 않는다.

const here = dirname(fileURLToPath(import.meta.url));
const webRoot = resolve(here, "../..");
const validationDir = resolve(webRoot, "../target/validation");
const wasmPath = resolve(webRoot, "src/wasm-pkg/litho_wasm_bg.wasm");

const BUDGET_MS = 50;
const SAMPLES = 5;

const PRESETS: readonly PresetId[] = [
  "dense_ls",
  "iso_line",
  "line_end",
  "contact_array",
  "l_shape",
];
const STATES: readonly ResistState[] = [
  "patterned",
  "all_resist",
  "all_removed",
];

/** 워커가 옮기기 전의 WASM 답 */
interface RawResist {
  state: ResistState;
  window_nm: number[];
  step_nm: number;
  level: number;
  diffusion_nm: number;
  opens_at: number;
  remains_at: number;
  line_points: Float32Array;
  line_offsets: Uint32Array;
  polygon_points: Float32Array;
  ring_offsets: Uint32Array;
  polygon_rings: Uint32Array;
  target_points: Float32Array;
  target_offsets: Uint32Array;
}

function solve(scenario: Scenario): Meta {
  const r = compute(scenario) as ComputeResult;
  if (!r.ok)
    throw new Error(`계산이 위반으로 끝났다: ${JSON.stringify(r.violations)}`);
  return r.meta;
}

/** 워커와 같은 창으로 읽는다. */
function read(meta: Meta, mode: ViewMode = "roi"): RawResist {
  const { cx, cy, halfWidth } = computeView(mode, meta);
  const value = resist(
    cx - halfWidth,
    cx + halfWidth,
    cy - halfWidth,
    cy + halfWidth,
    meta.display_pixel_nm,
  ) as RawResist | null;
  if (!value) throw new Error("영상이 있는데 컨투어가 없다");
  return value;
}

/** 0에서 시작해 늘기만 하고 `end`로 끝난다. */
function expectOffsets(offsets: Uint32Array, end: number, name: string) {
  expect(offsets.length, name).toBeGreaterThan(0);
  expect(offsets[0], `${name}의 처음`).toBe(0);
  for (let i = 1; i < offsets.length; i++)
    expect(offsets[i], `${name}[${i}]`).toBeGreaterThan(offsets[i - 1]);
  expect(offsets[offsets.length - 1], `${name}의 끝`).toBe(end);
}

function expectShapes(r: RawResist) {
  expect(STATES).toContain(r.state);
  expect(r.window_nm).toHaveLength(4);
  expect(r.step_nm).toBeGreaterThan(0);
  expect(r.step_nm).toBeLessThanOrEqual(4);
  for (const [points, offsets, name] of [
    [r.line_points, r.line_offsets, "line"],
    [r.polygon_points, r.ring_offsets, "ring"],
    [r.target_points, r.target_offsets, "target"],
  ] as const) {
    expect(points).toBeInstanceOf(Float32Array);
    expect(offsets).toBeInstanceOf(Uint32Array);
    expect(points.length % 2, `${name} 점 배열`).toBe(0);
    expectOffsets(offsets, points.length / 2, `${name}_offsets`);
    expect(points.every(Number.isFinite), `${name} 점`).toBe(true);
  }
  // 폴리곤마다 고리가 하나 이상이고 마지막 값은 전체 고리 수다.
  expectOffsets(r.polygon_rings, r.ring_offsets.length - 1, "polygon_rings");
}

beforeAll(() => {
  initSync({ module: readFileSync(wasmPath) });
});

describe("WASM 레지스트 내보내기", () => {
  // 이 파일의 WASM 인스턴스는 여기까지 계산한 적이 없다. 순서가 바뀌면 안 된다.
  it("계산 전에는 읽을 것이 없다", () => {
    expect(resist(-600, 600, -600, 600, 4)).toBeNull();
    expect(resist_cutline("horizontal", 0, -600, 600)).toBeNull();
    expect(sample_resist(0, 0)).toBeUndefined();
  });

  for (const preset of PRESETS) {
    it(`${preset}: 점과 오프셋 배열의 모양이 맞다`, () => {
      const meta = solve({ preset });
      const r = read(meta);
      expectShapes(r);
      expect(r.diffusion_nm).toBe(meta.diffusion_nm);
      expect(r.level).toBeCloseTo(meta.threshold_over_dose, 12);
      expect(r.opens_at).toBeLessThan(r.remains_at);
      // 타깃은 인쇄와 상관없이 있다.
      expect(r.target_points.length).toBeGreaterThan(0);
      if (r.state !== "patterned") expect(r.line_points.length).toBe(0);
      else expect(r.line_points.length).toBeGreaterThan(0);
      // 타일 전체의 창도 거절되지 않는다. 2D의 "계산 타일 전체"가 청하는 창이다.
      expectShapes(read(meta, "full"));
    });
  }

  it("주기 패턴의 가장 큰 피치에서도 두 표시 영역을 읽는다", () => {
    const catalog = preset_catalog() as PresetInfo[];
    for (const preset of ["dense_ls", "contact_array"] as const) {
      const pitch = catalog
        .find((p) => p.id === preset)
        ?.controls.find((c) => c.field === "pitch");
      if (!pitch) throw new Error(`${preset}에 피치 컨트롤이 없다`);
      const meta = solve({ preset, pitch_nm: pitch.max });
      expectShapes(read(meta, "roi"));
      expectShapes(read(meta, "full"));
    }
  });

  it("컷라인은 확산 뒤 표본 513점과 (from, to) 구간을 준다", () => {
    solve({ preset: "dense_ls" });
    const line = resist_cutline("horizontal", 0, -600, 600) as {
      blurred: Float32Array;
      intervals: Float32Array;
    };
    expect(line.blurred).toBeInstanceOf(Float32Array);
    expect(line.blurred).toHaveLength(513);
    expect(line.intervals).toBeInstanceOf(Float32Array);
    expect(line.intervals.length % 2).toBe(0);
    expect(line.intervals.length).toBeGreaterThan(0);
    for (let i = 1; i < line.intervals.length; i++)
      expect(line.intervals[i]).toBeGreaterThanOrEqual(line.intervals[i - 1]);
    // 세로선은 선 위를 따라가므로 가로선과 다른 표본이다.
    const vertical = resist_cutline("vertical", 0, -600, 600) as typeof line;
    expect(vertical.blurred).not.toEqual(line.blurred);
  });

  it("sample_resist는 확산을 씌운 한 점이다", () => {
    solve({ preset: "dense_ls" });
    const blurred = sample_resist(0, 0);
    expect(typeof blurred).toBe("number");
    expect(blurred).not.toBe(sample_aerial(0, 0));
  });

  // 리뷰 IN-02의 측정. 해상 한계 아래에서는 상이 균일해 도즈를 옮기면 전면 남음과 전면 제거를 오갈 뿐이다.
  it("밀집 L/S 70/35는 어느 도즈에서도 무늬가 없고 도즈를 권하지 않는다", () => {
    const dose = {
      field: "dose",
      default: 1,
      min: 0.5,
      max: 1.5,
      step: 0.01,
      unit: "none",
      digits: 2,
    } as const;
    for (const [value, state] of [
      [1, "all_resist"],
      [1.26, "all_removed"],
    ] as const) {
      const r = read(
        solve({
          preset: "dense_ls",
          pitch_nm: 70,
          cd_nm: 35,
          optics: { dose: value },
        }),
      );
      expect(r.state).toBe(state);
      // 열림과 남음 사이에 0.01 눈금이 없다.
      expect(Math.floor(r.opens_at * 100) + 1).toBeGreaterThan(
        Math.floor(r.remains_at * 100),
      );
      expect(
        contourMessage(
          { state: r.state, opensAt: r.opens_at, remainsAt: r.remains_at },
          dose,
        ),
      ).toBe(t("contour.no_contrast"));
    }
  });

  it("카탈로그의 컨트롤은 확산 길이 하나이고 두께가 있다", () => {
    const catalog = resist_catalog() as {
      controls: { field: string }[];
      thickness_nm: number;
    };
    expect(catalog.controls.map((c) => c.field)).toEqual(["diffusion"]);
    expect(catalog.thickness_nm).toBeGreaterThan(0);
  });

  it("잘못된 창은 패닉하지 않고 예외다", () => {
    solve({ preset: "dense_ls" });
    expect(() => resist(600, -600, -600, 600, 4)).toThrow(/window/);
    expect(() => resist(-600, 600, Number.NaN, 600, 4)).toThrow(/window/);
    expect(() => resist(-600, 600, -600, 600, 0)).toThrow(/spacing/);
    expect(() => resist_cutline("horizontal", 0, 600, -600)).toThrow(/window/);
    expect(() => resist_cutline("sideways", 0, -600, 600)).toThrow();
    // 예외 뒤에도 같은 인스턴스가 읽는다.
    expect(resist(-600, 600, -600, 600, 4)).not.toBeNull();
  });
});

describe("WASM 컨투어 시간", () => {
  const median = (values: number[]) =>
    [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

  // 판정이 아니라 측정이다.
  it("프리셋마다 관심 영역의 resist 시간을 재서 파일에 쓴다", () => {
    const presets: Record<
      string,
      { first_ms: number; repeat_ms: number; points: number }
    > = {};
    for (const preset of PRESETS) {
      const other: PresetId = preset === "dense_ls" ? "iso_line" : "dense_ls";
      const first: number[] = [];
      const repeat: number[] = [];
      let points = 0;
      for (let i = 0; i < SAMPLES; i++) {
        // 영상을 새로 풀게 해 흐린 계수를 버린다. 첫 읽기는 흐림까지, 둘째는 컨투어만이다.
        solve({ preset: other });
        const meta = solve({ preset });
        let t0 = performance.now();
        const r = read(meta);
        first.push(performance.now() - t0);
        t0 = performance.now();
        read(meta);
        repeat.push(performance.now() - t0);
        points = r.line_points.length / 2;
      }
      presets[preset] = {
        first_ms: median(first),
        repeat_ms: median(repeat),
        points,
      };
      console.log(
        `${preset} WASM 컨투어(관심 영역) 첫 읽기 ${presets[preset].first_ms.toFixed(1)} ms, 다시 읽기 ${presets[preset].repeat_ms.toFixed(1)} ms (선의 점 ${points})`,
      );
      if (presets[preset].first_ms > BUDGET_MS)
        console.warn(
          `경고: ${preset}의 컨투어가 목표 ${BUDGET_MS} ms를 넘는다(RESEARCH A7).`,
        );
      expect(presets[preset].first_ms).toBeGreaterThan(0);
    }
    mkdirSync(validationDir, { recursive: true });
    writeFileSync(
      resolve(validationDir, "wasm_contour_timing.json"),
      `${JSON.stringify({ budget_ms: BUDGET_MS, presets }, null, 2)}\n`,
    );
  }, 120_000);
});
