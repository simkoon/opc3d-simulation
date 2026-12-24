import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { compute, initSync } from "../wasm-pkg/litho_wasm.js";
import type { ComputeResult, Scenario } from "./types";

// WASM(Node)과 네이티브 litho-core가 같은 시나리오에서 같은 aerial image를 내는지 본다.
// 네이티브 기준 파일은 `cargo test -p litho-core --release --test native_dump`가 만든다.

const here = dirname(fileURLToPath(import.meta.url));
const webRoot = resolve(here, "../..");
const validationDir = resolve(webRoot, "../target/validation");
const wasmPath = resolve(webRoot, "src/wasm-pkg/litho_wasm_bg.wasm");

// 허용오차 1e-6: 두 경로 모두 f32 FFT이고 입력(해석 스펙트럼, 광원점)은 f64로 같은 식을 쓴다.
// 달라질 수 있는 것은 SIMD FFT의 덧셈 순서뿐이라 세기(0..1) 기준 1e-6 이내를 기대한다.
const TOLERANCE = 1e-6;

const dense: Scenario = { preset: "dense_ls" };

function readNative(): {
  aerial: Float32Array;
  stats: { min: number; max: number; center: number };
} {
  let bytes: Buffer;
  let json: string;
  try {
    bytes = readFileSync(resolve(validationDir, "native_dense_ls.f32"));
    json = readFileSync(resolve(validationDir, "native_dense_ls.json"), "utf8");
  } catch {
    throw new Error(
      "네이티브 기준 파일이 없다. cargo test -p litho-core --release --test native_dump 를 먼저 실행한다.",
    );
  }
  const aerial = new Float32Array(
    bytes.buffer,
    bytes.byteOffset,
    bytes.byteLength / 4,
  );
  return { aerial, stats: JSON.parse(json).stats };
}

function mustBeOk(r: ComputeResult) {
  if (!r.ok)
    throw new Error(`계산이 위반으로 끝났다: ${JSON.stringify(r.violations)}`);
  return r;
}

beforeAll(() => {
  // wasm-bindgen --target web 의 동기 초기화. 브라우저 쪽 워커는 init()으로 fetch 한다(가정 A11).
  initSync({ module: readFileSync(wasmPath) });
});

describe("WASM compute 대 네이티브", () => {
  it("밀집 L/S 기본 시나리오의 aerial image가 픽셀마다 1e-6 안에서 같다", () => {
    const native = readNative();
    const r = mustBeOk(compute(dense));
    expect(r.aerial).toBeInstanceOf(Float32Array);
    expect(r.aerial.length).toBe(native.aerial.length);
    let maxDiff = 0;
    for (let i = 0; i < native.aerial.length; i++) {
      maxDiff = Math.max(maxDiff, Math.abs(r.aerial[i] - native.aerial[i]));
    }
    console.log(`WASM 대 네이티브 최대 절대 차: ${maxDiff.toExponential(3)}`);
    expect(maxDiff).toBeLessThanOrEqual(TOLERANCE);
    for (const key of ["min", "max", "center"] as const) {
      expect(Math.abs(r.stats[key] - native.stats[key])).toBeLessThanOrEqual(
        TOLERANCE,
      );
    }
  });

  it("meta가 계약의 모양으로 나온다", () => {
    const { meta } = mustBeOk(compute(dense));
    expect(meta.grid).toEqual([54, 54]);
    expect(meta.display_grid).toEqual([216, 216]);
    expect(meta.tile_nm).toEqual([1920, 1920]);
    expect(meta.source_points).toBe(768);
    expect(meta.boundary).toBe("periodic");
    expect(meta.tone).toBe("bright_field");
    expect(meta.anchor_nm).toEqual([0, 0]);
    expect(meta.dims).toEqual({ pitch_nm: 120, cd_nm: 60, gap_nm: null });
    expect(meta.cutoff_pitch_nm).toBeCloseTo(75.2437, 3);
    expect(meta.optics.illumination).toBe("annular");
  });

  it("입력 위반은 구조화 오류로 돌아오고 계산하지 않는다", () => {
    const r = compute({
      preset: "dense_ls",
      pitch_nm: 120,
      cd_nm: 120,
    } satisfies Scenario);
    expect(r.ok).toBe(false);
    expect(r.violations).toEqual([
      {
        field: "cd",
        error: {
          code: "cd_not_less_than_pitch",
          params: { cd_nm: 120, pitch_nm: 120 },
        },
      },
    ]);
    const two = compute({
      preset: "dense_ls",
      pitch_nm: 59,
      cd_nm: Number.NaN,
    });
    expect(two.ok).toBe(false);
    expect(
      two.violations.map((v: { field: string }) => v.field).sort(),
    ).toEqual(["cd", "pitch"]);
  });

  it("형식이 틀린 시나리오는 JS 예외다", () => {
    expect(() => compute({ preset: "nope" })).toThrow();
    expect(() => compute("dense_ls")).toThrow();
  });

  it("1nm CD 변화가 중심 값에 드러난다", () => {
    const a = mustBeOk(compute({ preset: "dense_ls", cd_nm: 60 })).stats.center;
    const b = mustBeOk(compute({ preset: "dense_ls", cd_nm: 61 })).stats.center;
    expect(Math.abs(a - b)).toBeGreaterThanOrEqual(1e-3);
  });

  it("기본 시나리오 계산 시간(중앙값)을 잰다", () => {
    compute(dense); // 워밍업
    const times: number[] = [];
    for (let i = 0; i < 5; i++) {
      const t0 = performance.now();
      compute(dense);
      times.push(performance.now() - t0);
    }
    times.sort((x, y) => x - y);
    const median = times[2];
    mkdirSync(validationDir, { recursive: true });
    writeFileSync(
      resolve(validationDir, "wasm_timing.json"),
      `${JSON.stringify({ dense_ls_default_ms: median, samples_ms: times }, null, 2)}\n`,
    );
    console.log(
      `밀집 L/S 기본 시나리오 WASM 계산 중앙값: ${median.toFixed(1)} ms`,
    );
    expect(median).toBeGreaterThan(0);
  });
});
