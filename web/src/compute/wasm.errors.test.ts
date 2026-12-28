import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import {
  compute,
  initSync,
  optics_catalog,
  preset_catalog,
} from "../wasm-pkg/litho_wasm.js";
import type { ComputeResult, OpticsInfo, PresetInfo, Scenario } from "./types";

// WASM 경계에서 구조화 오류가 네이티브(crates/litho-core/tests/grid_errors.rs)와 같은
// 코드와 params로 나오는지 본다(PHYS-04, T-01-01). 검증은 코어에만 있다.

const here = dirname(fileURLToPath(import.meta.url));
const wasmPath = resolve(here, "../wasm-pkg/litho_wasm_bg.wasm");

beforeAll(() => {
  initSync({ module: readFileSync(wasmPath) });
});

function violationsOf(s: Scenario) {
  const r = compute(s) as ComputeResult;
  if (r.ok)
    throw new Error(`위반이어야 하는데 계산이 되었다: ${JSON.stringify(s)}`);
  return r.violations;
}

describe("WASM 경계의 구조화 오류", () => {
  it("CD가 피치 이상이면 cd 필드의 cd_not_less_than_pitch와 두 값이 온다", () => {
    const r = compute({ preset: "dense_ls", pitch_nm: 120, cd_nm: 120 });
    expect((r as ComputeResult).ok).toBe(false);
    const v = violationsOf({ preset: "dense_ls", pitch_nm: 120, cd_nm: 120 });
    expect(v).toHaveLength(1);
    expect(v[0].field).toBe("cd");
    expect(v[0].error.code).toBe("cd_not_less_than_pitch");
    expect(v[0].error.params).toEqual({ cd_nm: 120, pitch_nm: 120 });
  });

  it("CD NaN은 not_finite다", () => {
    const v = violationsOf({ preset: "dense_ls", cd_nm: Number.NaN });
    expect(v).toHaveLength(1);
    expect(v[0].field).toBe("cd");
    expect(v[0].error.code).toBe("not_finite");
    expect(v[0].error.params).toEqual({ field: "cd" });
  });

  it("피치 59는 out_of_range이고 params에 허용 범위가 있다", () => {
    const v = violationsOf({ preset: "dense_ls", pitch_nm: 59, cd_nm: 30 });
    expect(v).toHaveLength(1);
    expect(v[0].field).toBe("pitch");
    expect(v[0].error.code).toBe("out_of_range");
    expect(v[0].error.params).toEqual({
      field: "pitch",
      value: 59,
      min: 60,
      max: 1000,
    });
  });

  it("위반이 둘이면 둘 다 온다", () => {
    const v = violationsOf({
      preset: "dense_ls",
      pitch_nm: 2000,
      cd_nm: Number.NaN,
    });
    expect(v.map((x) => x.field).sort()).toEqual(["cd", "pitch"]);
  });

  it("알 수 없는 프리셋 이름은 예외를 던진다", () => {
    expect(() => compute({ preset: "nope" })).toThrow();
  });
});

describe("WASM preset_catalog", () => {
  it("dense_ls 항목이 일반 객체로 온다", () => {
    const catalog = preset_catalog() as PresetInfo[];
    expect(Array.isArray(catalog)).toBe(true);
    const dense = catalog.find((p) => p.id === "dense_ls");
    expect(dense).toBeDefined();
    expect(dense?.tone).toBe("bright_field");
    expect(dense?.boundary).toBe("periodic");
    expect(dense?.anchor_nm).toEqual([0, 0]);
    const nm = { step: 1, unit: "nm", digits: null };
    expect(dense?.controls).toEqual([
      { field: "pitch", default: 120, min: 60, max: 1000, ...nm },
      { field: "cd", default: 60, min: 10, max: 800, ...nm },
    ]);
    expect(Object.getPrototypeOf(dense)).toBe(Object.prototype);
    expect(dense?.fixed).toEqual({});
  });

  it("프리셋 5개가 정해진 순서로 오고 컨트롤 구성이 D-20과 같다", () => {
    const catalog = preset_catalog() as PresetInfo[];
    expect(catalog.map((p) => p.id)).toEqual([
      "dense_ls",
      "iso_line",
      "line_end",
      "contact_array",
      "l_shape",
    ]);
    const fieldsOf = (id: string) =>
      catalog.find((p) => p.id === id)?.controls.map((c) => c.field);
    expect(fieldsOf("dense_ls")).toEqual(["pitch", "cd"]);
    expect(fieldsOf("contact_array")).toEqual(["pitch", "cd"]);
    expect(fieldsOf("iso_line")).toEqual(["cd"]);
    expect(fieldsOf("line_end")).toEqual(["cd", "gap"]);
    expect(fieldsOf("l_shape")).toEqual(["cd"]);
  });

  it("고정 치수와 톤이 카탈로그에 실려 온다", () => {
    const catalog = preset_catalog() as PresetInfo[];
    const byId = (id: string) => catalog.find((p) => p.id === id);
    expect(byId("line_end")?.fixed).toEqual({ line_length_nm: 1500 });
    expect(byId("l_shape")?.fixed).toEqual({
      arm_vertical_nm: 500,
      arm_horizontal_nm: 250,
    });
    expect(byId("contact_array")?.tone).toBe("dark_field");
    expect(byId("iso_line")?.boundary).toBe("window");
  });

  it("l_shape을 기본값으로 계산하면 ok이고 비주기 meta가 온다", () => {
    const r = compute({ preset: "l_shape" }) as ComputeResult;
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.meta.preset).toBe("l_shape");
    expect(r.meta.tile_nm).toEqual([4096, 4096]);
    expect(r.meta.dims.pitch_nm).toBeNull();
    expect(r.meta.cutoff_pitch_nm).toBeNull();
    // 마스크는 aerial과 같은 표시 격자의 면적 커버리지 래스터다.
    expect(r.mask).toBeInstanceOf(Float32Array);
    expect(r.mask?.length).toBe(
      r.meta.display_grid[0] * r.meta.display_grid[1],
    );
    expect(r.mask?.every((v) => v >= 0 && v <= 1)).toBe(true);
  });
});

describe("WASM 광학", () => {
  it("optics_catalog가 형태마다의 컨트롤을 일반 객체로 준다", () => {
    const info = optics_catalog() as OpticsInfo;
    expect(Object.getPrototypeOf(info)).toBe(Object.prototype);
    expect(info.default_shape).toBe("annular");
    expect(
      info.shapes.map((s) => [
        s.id,
        s.group,
        s.controls.map((c) => c.field).join(" "),
      ]),
    ).toEqual([
      ["conventional", "conventional", "sigma_out na defocus dose"],
      ["annular", "annular", "sigma_out sigma_in na defocus dose"],
      ["dipole_x", "dipole", "sigma_out sigma_in pole_angle na defocus dose"],
      ["dipole_y", "dipole", "sigma_out sigma_in pole_angle na defocus dose"],
      ["cquad", "quadrupole", "sigma_out sigma_in pole_angle na defocus dose"],
      ["quasar", "quadrupole", "sigma_out sigma_in pole_angle na defocus dose"],
    ]);
    const quasar = info.shapes.at(-1);
    expect(quasar?.controls).toEqual([
      {
        field: "sigma_out",
        default: 0.9,
        min: 0.3,
        max: 0.95,
        step: 0.01,
        unit: "none",
        digits: 2,
      },
      {
        field: "sigma_in",
        default: 0.7,
        min: 0,
        max: 0.9,
        step: 0.01,
        unit: "none",
        digits: 2,
      },
      {
        field: "pole_angle",
        default: 35,
        min: 15,
        max: 90,
        step: 1,
        unit: "degree",
        digits: 0,
      },
      {
        field: "na",
        default: 1.35,
        min: 0.6,
        max: 1.35,
        step: 0.01,
        unit: "none",
        digits: 2,
      },
      {
        field: "defocus",
        default: 0,
        min: -200,
        max: 200,
        step: 1,
        unit: "nm",
        digits: null,
      },
      {
        field: "dose",
        default: 1,
        min: 0.5,
        max: 1.5,
        step: 0.01,
        unit: "none",
        digits: 2,
      },
    ]);
  });

  // 형태 이름은 틀린 값이 아니라 틀린 형식이다. 02-12는 링크에서 온 이름을 넘기기 전에 걸러야 한다.
  it("모르는 형태 이름은 예외를 던진다", () => {
    expect(() =>
      compute({ preset: "dense_ls", optics: { shape: "hexapole" } }),
    ).toThrow();
  });

  it("화면에 없는 값은 읽지 않고, 두 시그마의 차가 하한보다 작으면 sigma_in 위반이다", () => {
    const hidden = compute({
      preset: "dense_ls",
      optics: { shape: "conventional", sigma_in: Number.NaN, pole_angle: 999 },
    }) as ComputeResult;
    expect(hidden.ok).toBe(true);
    if (hidden.ok) expect(hidden.meta.optics.sigma_in).toBeNull();
    const v = violationsOf({ preset: "dense_ls", optics: { sigma_out: 0.6 } });
    expect(v).toEqual([
      {
        field: "sigma_in",
        error: {
          code: "sigma_in_not_less_than_sigma_out",
          params: { sigma_in: 0.7, sigma_out: 0.6, min_difference: 0.01 },
        },
      },
    ]);
    const ring = (sigma_in: number, sigma_out: number) =>
      compute({ preset: "dense_ls", optics: { sigma_in, sigma_out } }).ok;
    expect(ring(0.89, 0.9)).toBe(true);
    expect(ring(0.89, 0.895)).toBe(false);
  });

  it("optics가 없거나 na가 null이어도 기본 NA로 계산한다", () => {
    for (const s of [
      { preset: "dense_ls" },
      { preset: "dense_ls", optics: {} },
      { preset: "dense_ls", optics: { na: null } },
      { preset: "dense_ls", optics: { na: undefined } },
      { preset: "dense_ls", optics: undefined },
    ]) {
      const r = compute(s) as ComputeResult;
      expect(r.ok, JSON.stringify(s)).toBe(true);
      if (r.ok) expect(r.meta.optics.na).toBe(1.35);
    }
  });

  it("NA가 범위 밖이면 na 필드의 out_of_range다", () => {
    const v = violationsOf({ preset: "dense_ls", optics: { na: 1.36 } });
    expect(v).toHaveLength(1);
    expect(v[0].field).toBe("na");
    expect(v[0].error.params).toEqual({
      field: "na",
      value: 1.36,
      min: 0.6,
      max: 1.35,
    });
  });
});
