import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { ko } from "../i18n/ko";
import {
  compute,
  initSync,
  resist_catalog,
  resist_cutline,
} from "../wasm-pkg/litho_wasm.js";
import type { ComputeResult, ControlSpec } from "./types";

// `note.isofocal`의 문장을 실제 코어로 다시 잰다(T-02.1-77). 문장이 말하는 것은 기본 조건에서
// 디포커스가 ±RANGE_NM 안이면 확산 길이의 허용 범위 전체에서 컨투어의 가장자리가 BOUND_NM 미만으로
// 움직이고 대비는 낮아지기만 한다는 것이다. 문장에 적힌 수는 아래 두 상수와 견준다. ±190 nm의
// 뒤집힘은 2D 화면에서 `look.spec.ts` (25)가 본다.

/** 문장에 적힌 디포커스의 범위(± nm) */
const RANGE_NM = 150;
/** 문장에 적힌 가장자리 이동의 한계(nm) */
const BOUND_NM = 1;
/** 디포커스를 재는 간격(nm) */
const DEFOCUS_STEP_NM = 10;
/** 가운데 컷라인에서 읽는 범위(± nm). 표시 영역과 같다. */
const HALF_NM = 600;

const here = dirname(fileURLToPath(import.meta.url));
const wasmPath = resolve(here, "../wasm-pkg/litho_wasm_bg.wasm");

/** 컷라인의 가장자리 자리(nm)와 확산 뒤 세기의 명암 */
interface Cut {
  edges: number[];
  contrast: number;
}

const DEFOCUS = Array.from(
  { length: (2 * RANGE_NM) / DEFOCUS_STEP_NM + 1 },
  (_, i) => -RANGE_NM + i * DEFOCUS_STEP_NM,
);
/** 확산 길이의 모든 눈금. 코어의 컨트롤에서 읽는다. */
let diffusions: number[] = [];
const cuts = new Map<string, Cut>();
const cut = (defocus: number, diffusion: number): Cut => {
  const found = cuts.get(`${defocus}/${diffusion}`);
  if (!found) throw new Error(`재지 않은 조건 ${defocus}/${diffusion}`);
  return found;
};

beforeAll(() => {
  initSync({ module: readFileSync(wasmPath) });
  const { controls } = resist_catalog() as { controls: ControlSpec[] };
  const spec = controls.find((c) => c.field === "diffusion");
  if (!spec) throw new Error("확산 길이의 명세가 없다");
  diffusions = Array.from(
    { length: Math.round((spec.max - spec.min) / spec.step) + 1 },
    (_, i) => spec.min + i * spec.step,
  );
  for (const defocus of DEFOCUS) {
    // 정확한 기본 조건에서 디포커스만 바꾼다. 확산은 영상에 들어가지 않는다(C-16).
    const result = compute({
      preset: "dense_ls",
      optics: { defocus },
    }) as ComputeResult;
    if (!result.ok) throw new Error(JSON.stringify(result.violations));
    for (const diffusion of diffusions) {
      compute({
        preset: "dense_ls",
        optics: { defocus },
        diffusion_nm: diffusion,
      });
      const line = resist_cutline("horizontal", 0, -HALF_NM, HALF_NM) as {
        blurred: Float32Array;
        intervals: Float32Array;
      };
      let low = Number.POSITIVE_INFINITY;
      let high = Number.NEGATIVE_INFINITY;
      for (const v of line.blurred) {
        low = Math.min(low, v);
        high = Math.max(high, v);
      }
      cuts.set(`${defocus}/${diffusion}`, {
        edges: Array.from(line.intervals),
        contrast: high - low,
      });
    }
  }
}, 60_000);

describe("note.isofocal의 문장", () => {
  it("범위 안의 모든 조건에서 가장자리가 한계 미만으로 움직인다", () => {
    expect(diffusions[0]).toBe(0);
    expect(diffusions).toEqual(expect.arrayContaining([5, 25, 50]));
    const nominal = cut(0, 0).edges;
    // 밀집 L/S 120/60: 라인 11개의 끝 22개(양 끝 둘은 창의 끝이다).
    expect(nominal).toHaveLength(22);
    let worst = 0;
    for (const defocus of DEFOCUS) {
      for (const diffusion of diffusions) {
        const { edges } = cut(defocus, diffusion);
        const where = `z=${defocus} d=${diffusion}`;
        expect(edges, where).toHaveLength(nominal.length);
        for (const [i, edge] of edges.entries())
          worst = Math.max(worst, Math.abs(edge - nominal[i]));
      }
    }
    expect(worst).toBeLessThan(BOUND_NM);
    // 비교가 실제로 무언가를 잰다: 확산 50의 끝에서는 0.5 nm가 넘게 움직인다.
    expect(worst).toBeGreaterThan(0.5);
  });

  it("디포커스와 확산 길이를 키우면 명암이 낮아지기만 한다", () => {
    const slack = 1e-6;
    for (const diffusion of diffusions) {
      for (const defocus of DEFOCUS) {
        if (defocus === 0) continue;
        const toward = defocus - Math.sign(defocus) * DEFOCUS_STEP_NM;
        expect(
          cut(defocus, diffusion).contrast,
          `z=${defocus} d=${diffusion}`,
        ).toBeLessThanOrEqual(cut(toward, diffusion).contrast + slack);
      }
    }
    for (const defocus of DEFOCUS) {
      for (let i = 1; i < diffusions.length; i++) {
        expect(
          cut(defocus, diffusions[i]).contrast,
          `z=${defocus} d=${diffusions[i]}`,
        ).toBeLessThanOrEqual(cut(defocus, diffusions[i - 1]).contrast + slack);
      }
    }
    expect(cut(RANGE_NM, 50).contrast).toBeLessThan(cut(0, 0).contrast);
  });

  it("문장에 적힌 수가 여기서 잰 범위와 한계다", () => {
    expect(ko["note.isofocal"]).toContain(`±${RANGE_NM} nm 안이면`);
    expect(ko["note.isofocal"]).toContain(`${BOUND_NM} nm 미만`);
    expect(ko["note.isofocal"]).not.toContain("옮기지 않");
  });
});
