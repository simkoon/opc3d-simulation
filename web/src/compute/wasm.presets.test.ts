import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { compute, initSync } from "../wasm-pkg/litho_wasm.js";
import type { ComputeResult, Scenario } from "./types";

// 다섯 프리셋 기본값에서 WASM 빌드가 검증된 네이티브 엔진과 같은 통계를 내는지 본다(IMG-03).
// 네이티브 기준은 `cargo test -p litho-core --release --test native_dump`가 만든다.
// 같은 파일에서 프리셋마다 계산 시간을 재서 wasm_timing.json에 남긴다(가정 A6).

const here = dirname(fileURLToPath(import.meta.url));
const webRoot = resolve(here, "../..");
const validationDir = resolve(webRoot, "../target/validation");
const wasmPath = resolve(webRoot, "src/wasm-pkg/litho_wasm_bg.wasm");

// 허용오차 1e-6은 밀집 L/S 일치 테스트(wasm.parity.test.ts)와 같다. 통계는 세기(0..1) 기준 절대 차,
// 배열 합계는 상대 차다. 실측값은 테스트 로그에 남는다.
const TOLERANCE = 1e-6;
// 가정 A6: Abbe 한 번이 WASM에서 150 ms 이하. 넘어도 테스트는 실패하지 않고 경고만 낸다(공유 러너에서 흔들린다).
const BUDGET_MS = 150;
const WARMUP = 1;
const SAMPLES = 5;

const PRESETS = [
  "dense_ls",
  "iso_line",
  "line_end",
  "contact_array",
  "l_shape",
] as const;

interface NativeEntry {
  stats: { min: number; max: number; center: number };
  grid: [number, number];
  display_grid: [number, number];
  source_points: number;
  aerial_len: number;
  aerial_sum: number;
}

function readNative(): Record<string, NativeEntry> {
  try {
    return JSON.parse(
      readFileSync(resolve(validationDir, "native_presets.json"), "utf8"),
    );
  } catch {
    throw new Error(
      "네이티브 기준 파일이 없다. cargo test -p litho-core --release --test native_dump 를 먼저 실행한다.",
    );
  }
}

function readNativeAerial(name: string): Float32Array {
  const bytes = readFileSync(resolve(validationDir, `native_${name}.f32`));
  return new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
}

function mustBeOk(r: ComputeResult) {
  if (!r.ok)
    throw new Error(`계산이 위반으로 끝났다: ${JSON.stringify(r.violations)}`);
  return r;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

beforeAll(() => {
  initSync({ module: readFileSync(wasmPath) });
});

describe("다섯 프리셋: WASM 대 네이티브", () => {
  const native = readNative();

  for (const name of PRESETS) {
    it(`${name}: 통계, 격자, 광원점 수, 배열 합계가 네이티브와 같다`, () => {
      const expected = native[name];
      expect(
        expected,
        `${name} 기준이 native_presets.json에 없다`,
      ).toBeTruthy();
      const scenario: Scenario = { preset: name };
      const r = mustBeOk(compute(scenario));

      expect(r.meta.grid).toEqual(expected.grid);
      expect(r.meta.display_grid).toEqual(expected.display_grid);
      expect(r.meta.source_points).toBe(expected.source_points);
      expect(r.aerial.length).toBe(expected.aerial_len);

      const statDiffs = (["min", "max", "center"] as const).map((key) =>
        Math.abs(r.stats[key] - expected.stats[key]),
      );
      let sum = 0;
      for (const v of r.aerial) sum += v;
      const sumRel = Math.abs(sum - expected.aerial_sum) / expected.aerial_sum;

      const nativeAerial = readNativeAerial(name);
      expect(nativeAerial.length).toBe(r.aerial.length);
      let maxDiff = 0;
      for (let i = 0; i < nativeAerial.length; i++) {
        maxDiff = Math.max(maxDiff, Math.abs(r.aerial[i] - nativeAerial[i]));
      }
      console.log(
        `${name}: 통계 최대 절대 차 ${Math.max(...statDiffs).toExponential(3)}, 합계 상대 차 ${sumRel.toExponential(3)}, 픽셀 최대 절대 차 ${maxDiff.toExponential(3)}`,
      );

      for (const d of statDiffs) expect(d).toBeLessThanOrEqual(TOLERANCE);
      expect(sumRel).toBeLessThanOrEqual(TOLERANCE);
    });
  }
});

describe("다섯 프리셋: WASM 계산 시간", () => {
  // 판정이 아니라 측정이다. 바쁜 기계에서 기본 제한 5초에 걸리지 않게 시간을 넉넉히 준다.
  it("프리셋마다 워밍업 뒤 중앙값(ms)을 재서 wasm_timing.json에 쓴다", () => {
    const presets: Record<
      string,
      { median_ms: number; samples_ms: number[]; source_points: number }
    > = {};
    for (const name of PRESETS) {
      const scenario: Scenario = { preset: name };
      // 같은 입력을 다시 주면 코어는 들고 있는 영상을 돌려줄 뿐 풀지 않는다(C-14). 재기 전마다
      // 다른 패턴을 계산해 그 영상을 밀어낸다.
      const other: Scenario = {
        preset: name === "dense_ls" ? "iso_line" : "dense_ls",
      };
      let sourcePoints = 0;
      for (let i = 0; i < WARMUP; i++)
        sourcePoints = mustBeOk(compute(scenario)).meta.source_points;
      const samples: number[] = [];
      for (let i = 0; i < SAMPLES; i++) {
        compute(other);
        const t0 = performance.now();
        compute(scenario);
        samples.push(performance.now() - t0);
      }
      const m = median(samples);
      presets[name] = {
        median_ms: m,
        samples_ms: samples,
        source_points: sourcePoints,
      };
      console.log(
        `${name} 기본값 WASM 계산 중앙값: ${m.toFixed(1)} ms (광원점 ${sourcePoints})`,
      );
      if (m > BUDGET_MS) {
        console.warn(
          `경고: ${name}이 ${m.toFixed(1)} ms로 가정 A6의 ${BUDGET_MS} ms를 넘는다. 사용자 확인이 필요하다.`,
        );
      }
      expect(m).toBeGreaterThan(0);
    }
    mkdirSync(validationDir, { recursive: true });
    writeFileSync(
      resolve(validationDir, "wasm_timing.json"),
      `${JSON.stringify(
        {
          dense_ls_default_ms: presets.dense_ls.median_ms,
          samples_ms: presets.dense_ls.samples_ms,
          budget_ms: BUDGET_MS,
          presets,
        },
        null,
        2,
      )}\n`,
    );
  }, 120_000);
});
