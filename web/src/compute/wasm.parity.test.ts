import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import {
  compute,
  cutline,
  initSync,
  sample_aerial,
} from "../wasm-pkg/litho_wasm.js";
import type { ComputeResult, Scenario } from "./types";

// WASM(Node)과 네이티브 litho-core가 같은 시나리오에서 같은 aerial image를 내는지 본다.
// 네이티브 기준 파일은 `cargo test -p litho-core --release --test native_dump`가 만든다.
// 계산 시간은 wasm.presets.test.ts가 다섯 프리셋에서 재서 wasm_timing.json에 쓴다(쓰는 곳을 한 파일로 둔다).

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
    expect(meta.source_points).toBe(6120);
    expect(meta.boundary).toBe("periodic");
    expect(meta.tone).toBe("bright_field");
    expect(meta.anchor_nm).toEqual([0, 0]);
    expect(meta.dims).toEqual({ pitch_nm: 120, cd_nm: 60, gap_nm: null });
    // 밀집 L/S는 x 방향으로만 반복된다.
    expect(meta.cutoff_pitch_nm?.x).toBeCloseTo(75.2437, 3);
    expect(meta.cutoff_pitch_nm?.y).toBeNull();
    expect(meta.optics.shape).toBe("annular");
    expect(meta.optics.sigma_in).toBe(0.7);
    expect(meta.optics.pole_angle_deg).toBeNull();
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
});

describe("compute의 퓨필 데이터", () => {
  it("밀집 L/S: 광원 윤곽 하나와 [m, n, x, y, amplitude, pass] 배열이 온다", () => {
    const { pupil } = mustBeOk(compute(dense));
    expect(pupil?.na).toBe(1.35);
    expect(pupil?.source).toEqual([
      { r_in: 0.7 * 1.35, r_out: 0.9 * 1.35, start_deg: 0, span_deg: 360 },
    ]);
    if (pupil?.content.kind !== "orders") throw new Error("차수가 아니다");
    const { orders, spacing } = pupil.content;
    expect(orders).toBeInstanceOf(Float32Array);
    expect(orders.length % 6).toBe(0);
    expect(spacing).toBeCloseTo(193 / 120, 12);
    const rows = Array.from({ length: orders.length / 6 }, (_, i) =>
      orders.subarray(6 * i, 6 * i + 6),
    );
    const first = rows.find((r) => r[0] === 1 && r[1] === 0);
    // 원 두 개의 겹침으로 구한 값은 31.18%다(네이티브 orders 테스트).
    expect(first?.[5]).toBeGreaterThan(0.307);
    expect(first?.[5]).toBeLessThan(0.316);
    expect(rows.find((r) => r[0] === 0)?.[5]).toBe(1);
  });

  it("라인 엔드: 차수 없이 317 x 197의 스펙트럼 크기가 온다", () => {
    const { pupil } = mustBeOk(compute({ preset: "line_end" }));
    if (pupil?.content.kind !== "continuous") {
      throw new Error("이어진 스펙트럼이 아니다");
    }
    const { nx, ny, step, background, magnitude } = pupil.content;
    expect([nx, ny, background]).toEqual([317, 197, true]);
    expect(step).toBe(1 / 48);
    expect(magnitude).toBeInstanceOf(Float32Array);
    expect(magnitude.length).toBe(nx * ny);
    expect(magnitude.reduce((a, b) => Math.max(a, b), 0)).toBe(1);
  });
});

describe("compute의 계산 등급", () => {
  const l: Scenario = { preset: "l_shape" };

  it("options가 없거나 등급이 없으면 final이다", () => {
    for (const options of [undefined, null, {}, { quality: undefined }]) {
      const { meta } = mustBeOk(compute(l, options));
      expect(meta.quality).toBe("final");
      expect(meta.source_points).toBe(1140);
    }
  });

  it("느린 패턴의 미리보기는 광원점이 적고 스스로 preview라고 말한다", () => {
    // 같은 시나리오의 최종 영상이 있으면 그것이 온다(C-14). 다른 패턴을 먼저 계산해 비운다.
    mustBeOk(compute(dense));
    const low = mustBeOk(compute(l, { quality: "preview" }));
    expect(low.meta.quality).toBe("preview");
    expect(low.meta.source_points).toBe(192);
    expect(low.aerial.length).toBe(mustBeOk(compute(l)).aerial.length);
  });

  it("줄일 것이 없는 패턴의 미리보기는 final이고 최종과 비트까지 같다", () => {
    const low = mustBeOk(compute(dense, { quality: "preview" }));
    const full = mustBeOk(compute(dense));
    expect(low.meta.quality).toBe("final");
    expect(low.aerial).toEqual(full.aerial);
    expect(low.stats).toEqual(full.stats);
  });

  it("모르는 등급, 모르는 항목, 객체가 아닌 options는 JS 예외다", () => {
    for (const options of [
      { quality: "draft" },
      { quality: null },
      { quality: "final", cutline: 1 },
      { source_points: 100000 },
      "preview",
      1,
      [],
    ]) {
      expect(
        () => compute(l, options as object),
        JSON.stringify(options),
      ).toThrow();
    }
  });
});

describe("WASM 대 네이티브: 기본값이 아닌 광학", () => {
  interface Entry {
    scenario: Scenario;
    stats: { min: number; max: number; center: number };
    aerial_len: number;
  }

  // 시나리오는 네이티브 기준 파일에 담긴 것을 그대로 읽어 계산한다.
  function readOptics(): [string, Entry][] {
    try {
      return Object.entries(
        JSON.parse(
          readFileSync(resolve(validationDir, "native_optics.json"), "utf8"),
        ) as Record<string, Entry>,
      );
    } catch {
      throw new Error(
        "네이티브 기준 파일이 없다. cargo test -p litho-core --release --test native_dump 를 먼저 실행한다.",
      );
    }
  }

  it("디포커스, 조명, NA를 바꾼 두 시나리오의 영상이 픽셀마다 1e-6 안에서 같다", () => {
    const entries = readOptics();
    expect(entries.map(([name]) => name).sort()).toEqual([
      "contact_dipole",
      "l_shape_quasar",
    ]);
    for (const [name, expected] of entries) {
      const r = mustBeOk(compute(expected.scenario));
      // 기본 광학이 아닌 것을 실제로 계산했다.
      expect(r.meta.optics.defocus_nm).toBe(expected.scenario.optics?.defocus);
      expect(r.meta.optics.defocus_nm).not.toBe(0);
      expect(r.meta.optics.shape).toBe(expected.scenario.optics?.shape);
      const bytes = readFileSync(
        resolve(validationDir, `native_optics_${name}.f32`),
      );
      const native = new Float32Array(
        bytes.buffer,
        bytes.byteOffset,
        bytes.byteLength / 4,
      );
      expect(r.aerial.length).toBe(expected.aerial_len);
      expect(native.length).toBe(expected.aerial_len);
      let maxDiff = 0;
      for (let i = 0; i < native.length; i++) {
        maxDiff = Math.max(maxDiff, Math.abs(r.aerial[i] - native[i]));
      }
      console.log(
        `${name}: WASM 대 네이티브 최대 절대 차 ${maxDiff.toExponential(3)}`,
      );
      expect(maxDiff).toBeLessThanOrEqual(TOLERANCE);
      for (const key of ["min", "max", "center"] as const) {
        expect(
          Math.abs(r.stats[key] - expected.stats[key]),
        ).toBeLessThanOrEqual(TOLERANCE);
      }
    }
  });
});

describe("sample_aerial", () => {
  it("기준점에서 stats.center와 같고, 표시 픽셀 중심에서 그 픽셀과 같다", () => {
    const r = mustBeOk(compute({ preset: "l_shape" }));
    expect(sample_aerial(0, 0)).toBe(r.stats.center);
    const [tx, ty] = r.meta.tile_nm;
    const [gw, gh] = r.meta.display_grid;
    const [ix, iy] = [gw / 2 + 3, gh / 2 + 7];
    const got = sample_aerial(
      -tx / 2 + ((ix + 0.5) * tx) / gw,
      -ty / 2 + ((iy + 0.5) * ty) / gh,
    );
    expect(Math.abs((got ?? Number.NaN) - r.aerial[iy * gw + ix])).toBeLessThan(
      1e-5,
    );
    expect(sample_aerial(tx, 0)).toBeUndefined();
  });

  it("위반으로 끝난 계산 뒤에는 옛 영상을 읽지 않는다", () => {
    compute(dense);
    expect(sample_aerial(0, 0)).toBeTypeOf("number");
    expect(compute({ preset: "dense_ls", cd_nm: 500 }).ok).toBe(false);
    expect(sample_aerial(0, 0)).toBeUndefined();
  });
});

describe("cutline", () => {
  const at = (i: number) => -600 + (1200 * i) / 512;

  it("양 끝을 포함한 513점이고 점마다 sample_aerial과 같다", () => {
    mustBeOk(compute({ preset: "l_shape" }));
    const horizontal = cutline("horizontal", 250, -600, 600);
    const vertical = cutline("vertical", -30, -600, 600);
    expect(horizontal).toBeInstanceOf(Float32Array);
    expect([horizontal?.length, vertical?.length]).toEqual([513, 513]);
    for (const i of [0, 1, 137, 256, 400, 512]) {
      for (const [got, want] of [
        [horizontal?.[i], sample_aerial(at(i), 250)],
        [vertical?.[i], sample_aerial(-30, at(i))],
      ]) {
        expect(Math.abs((got ?? 9) - (want ?? -9))).toBeLessThanOrEqual(1e-6);
      }
    }
  });

  it("타일 밖, 위반 뒤에는 undefined이고 모르는 방향은 예외다", () => {
    mustBeOk(compute(dense));
    expect(cutline("horizontal", 0, -5000, 600)).toBeUndefined();
    expect(cutline("horizontal", Number.NaN, -600, 600)).toBeUndefined();
    expect(() => cutline("diagonal", 0, -600, 600)).toThrow();
    expect(compute({ preset: "dense_ls", cd_nm: 500 }).ok).toBe(false);
    expect(cutline("horizontal", 0, -600, 600)).toBeUndefined();
  });
});

describe("도즈", () => {
  it("영상은 그대로이고 임계선만 옮긴다", () => {
    const base = mustBeOk(compute(dense));
    const more = mustBeOk(compute({ ...dense, optics: { dose: 1.25 } }));
    expect(base.meta.threshold).toBe(0.3131);
    expect(base.meta.threshold_over_dose).toBe(0.3131);
    expect(more.meta.threshold_over_dose).toBe(0.3131 / 1.25);
    expect(more.meta.optics.dose).toBe(1.25);
    expect(more.aerial).toEqual(base.aerial);
    expect(more.stats).toEqual(base.stats);
  });

  it("최종 영상이 있으면 도즈만 바꾼 미리보기 요청에도 최종이 온다", () => {
    const l: Scenario = { preset: "l_shape" };
    const full = mustBeOk(compute(l));
    const low = mustBeOk(
      compute({ ...l, optics: { dose: 0.8 } }, { quality: "preview" }),
    );
    expect(low.meta.quality).toBe("final");
    expect(low.meta.source_points).toBe(full.meta.source_points);
    expect(low.aerial).toEqual(full.aerial);
  });
});
