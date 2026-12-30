import { describe, expect, it } from "vitest";
import type { Meta, ParamField, Stats } from "../compute/types";
import { ko } from "../i18n/ko";
import {
  PROCESS_STEPS,
  type Region,
  type StepContext,
  type StepId,
  stepOfRegion,
} from "./processSteps";

/** 띠가 읽는 항목만 담은 결과 */
function meta(patch: {
  preset?: Meta["preset"];
  dims?: Partial<Meta["dims"]>;
  optics?: Partial<Meta["optics"]>;
}): Meta {
  return {
    preset: patch.preset ?? "dense_ls",
    dims: { pitch_nm: 120, cd_nm: 60, gap_nm: null, ...patch.dims },
    optics: {
      shape: "annular",
      na: 1.35,
      sigma_out: 0.9,
      sigma_in: 0.7,
      defocus_nm: 0,
      dose: 1,
      ...patch.optics,
    },
    diffusion_nm: 5,
  } as Meta;
}

const stats: Stats = { min: 0.0136, max: 0.261, center: 0.0136 };

const cellValue = (id: StepId, context: Partial<StepContext> = {}) => {
  const step = PROCESS_STEPS.find((s) => s.id === id);
  if (!step) throw new Error(id);
  return step.value({
    meta: meta({}),
    stats,
    notComputed: false,
    resist: { state: "patterned" },
    ...context,
  });
};

describe("공정 단계의 목록", () => {
  it("빛이 지나는 순서이고 다섯 단계 모두 갈 곳이 있다", () => {
    expect(PROCESS_STEPS.map((s) => s.id)).toEqual([
      "source",
      "mask",
      "pupil",
      "aerial",
      "wafer",
    ]);
    expect(PROCESS_STEPS.map((s) => ko[s.name])).toEqual([
      "광원",
      "마스크",
      "퓨필",
      "Aerial image",
      "웨이퍼",
    ]);
    for (const step of PROCESS_STEPS) {
      expect(step.target, step.id).toBeTruthy();
    }
    expect(PROCESS_STEPS.filter((s) => s.result).map((s) => s.id)).toEqual([
      "aerial",
      "wafer",
    ]);
  });

  it("웨이퍼는 aerial 패널의 컨투어 범례로 가고 두 패널과 레지스트 묶음을 켠다", () => {
    expect(PROCESS_STEPS.at(-1)?.target).toEqual({
      scroll: "#aerial-panel",
      focus: "#contour-key",
      highlight: ["#aerial-panel", "#cutline-panel", "#resist-group"],
    });
    expect(Object.hasOwn(ko, "rail.wafer_sr")).toBe(false);
  });
});

describe("단계의 값", () => {
  it("광원: 안쪽 반경이 있으면 범위, 원형은 값 하나다", () => {
    expect(cellValue("source")).toBe("환형 · σ 0.70~0.90");
    expect(
      cellValue("source", { meta: meta({ optics: { shape: "dipole_x" } }) }),
    ).toBe("다이폴 X · σ 0.70~0.90");
    expect(
      cellValue("source", { meta: meta({ optics: { shape: "quasar" } }) }),
    ).toBe("쿼드러폴 대각 · σ 0.70~0.90");
    expect(
      cellValue("source", {
        meta: meta({ optics: { shape: "conventional", sigma_in: null } }),
      }),
    ).toBe("원형 · σ 0.90");
  });

  it("마스크: 그 패턴에 있는 치수만 적는다", () => {
    expect(cellValue("mask")).toBe("밀집 라인/스페이스 · 피치 120, CD 60");
    expect(
      cellValue("mask", {
        meta: meta({ preset: "iso_line", dims: { pitch_nm: null } }),
      }),
    ).toBe("고립 라인 · CD 60");
    expect(
      cellValue("mask", {
        meta: meta({
          preset: "line_end",
          dims: { pitch_nm: null, gap_nm: 100 },
        }),
      }),
    ).toBe("라인 엔드 · CD 60, 팁 간격 100");
    expect(cellValue("mask", { meta: meta({ preset: "contact_array" }) })).toBe(
      "콘택 어레이 · 피치 120, CD 60",
    );
  });

  it("퓨필: NA는 두 자리, 디포커스는 값 그대로이고 음수 부호는 U+2212다", () => {
    expect(cellValue("pupil")).toBe("NA 1.35 · 디포커스 0 nm");
    expect(
      cellValue("pupil", {
        meta: meta({ optics: { na: 0.8, defocus_nm: -100 } }),
      }),
    ).toBe("NA 0.80 · 디포커스 \u2212100 nm");
  });

  it("Aerial image: 통계의 최소와 최대, 계산되지 않음이면 그 말이다", () => {
    expect(cellValue("aerial")).toBe("강도 0.0136~0.2610");
    expect(cellValue("aerial", { notComputed: true })).toBe("계산되지 않음");
    // 다른 칸은 마지막으로 그려진 결과의 값을 그대로 둔다.
    expect(cellValue("source", { notComputed: true })).toBe(
      "환형 · σ 0.70~0.90",
    );
    expect(cellValue("pupil", { notComputed: true })).toBe(
      "NA 1.35 · 디포커스 0 nm",
    );
  });

  it("결과가 없으면 다섯 칸 모두 —이다", () => {
    const none = { meta: null, stats: null, resist: null };
    for (const { id } of PROCESS_STEPS) {
      expect(cellValue(id, none), id).toBe("—");
    }
  });

  it("웨이퍼: 확산 길이와 도즈, 전면 남음과 전면 제거, 계산되지 않음", () => {
    expect(cellValue("wafer")).toBe("확산 5 nm · 도즈 1.00");
    expect(cellValue("wafer", { meta: meta({ optics: { dose: 1.25 } }) })).toBe(
      "확산 5 nm · 도즈 1.25",
    );
    expect(cellValue("wafer", { resist: { state: "all_resist" } })).toBe(
      "전면 남음",
    );
    expect(cellValue("wafer", { resist: { state: "all_removed" } })).toBe(
      "전면 제거",
    );
    // 계산되지 않음에서는 스토어가 컨투어를 지운다. 다른 결과 칸과 같은 말이다.
    expect(cellValue("wafer", { notComputed: true, resist: null })).toBe(
      "계산되지 않음",
    );
    expect(cellValue("wafer", { resist: null })).toBe("—");
  });
});

describe("포커스가 들어간 영역의 단계", () => {
  const table: [StepId, (Region | ParamField)[]][] = [
    ["source", ["illumination", "sigma_out", "sigma_in", "pole_angle"]],
    ["pupil", ["na", "defocus", "pupil"]],
    ["mask", ["preset", "pitch", "cd", "gap", "mask"]],
    ["aerial", ["dose", "view", "aerial", "cutline"]],
    ["wafer", ["diffusion", "resist", "contour"]],
  ];

  it.each(table)("%s", (step, regions) => {
    for (const region of regions) {
      expect(stepOfRegion(region), region).toBe(step);
    }
  });

  it("모르는 영역과 영역이 아닌 곳은 지금 단계를 바꾸지 않는다", () => {
    for (const region of [null, undefined, "", "header", "toString"]) {
      expect(stepOfRegion(region), String(region)).toBeNull();
    }
  });
});
