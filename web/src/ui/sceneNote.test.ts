import { describe, expect, it } from "vitest";
import type {
  ControlSpec,
  ParamField,
  Scenario,
  SourceShape,
} from "../compute/types";
import { isIsoFocal, secondNote } from "./sceneNote";

// 컨트롤의 명세는 코어가 준다. 시험의 수는 화면의 코드에 상수가 없음을 보이려고 실제 기본값과 다르게 둔다.
const spec = (field: ParamField, value: number, step: number): ControlSpec => ({
  field,
  default: value,
  min: 0,
  max: 1000,
  step,
  unit: "nm",
  digits: null,
});

const SPECS = [
  spec("pitch", 100, 1),
  spec("cd", 50, 1),
  spec("sigma_out", 0.7, 0.01),
  spec("sigma_in", 0.4, 0.01),
  spec("na", 1.2, 0.01),
  spec("defocus", 0, 1),
  spec("dose", 1, 0.01),
  spec("diffusion", 5, 1),
];

const BASE: Scenario = { preset: "dense_ls" };

const iso = (
  scenario: Scenario,
  specs: ControlSpec[] = SPECS,
  shape: SourceShape = "annular",
) => isIsoFocal(scenario, specs, shape, "annular");

describe("isIsoFocal", () => {
  it("기준 프리셋에서 아무 값도 바꾸지 않았으면 참이다", () => {
    expect(iso(BASE)).toBe(true);
    expect(iso({ preset: "dense_ls", optics: {} })).toBe(true);
  });

  it.each<[string, Scenario]>([
    ["피치", { ...BASE, pitch_nm: 101 }],
    ["CD", { ...BASE, cd_nm: 49 }],
    ["NA", { ...BASE, optics: { na: 1.19 } }],
    ["바깥쪽 시그마", { ...BASE, optics: { sigma_out: 0.71 } }],
    ["안쪽 시그마", { ...BASE, optics: { sigma_in: 0.39 } }],
    ["도즈", { ...BASE, optics: { dose: 1.01 } }],
  ])("%s가 기본값과 다르면 거짓이다", (_, scenario) => {
    expect(iso(scenario)).toBe(false);
  });

  it("조명 형태가 기본 형태가 아니면 거짓이다", () => {
    expect(iso(BASE, SPECS, "dipole_x")).toBe(false);
  });

  it("다른 프리셋이면 거짓이다", () => {
    expect(iso({ preset: "iso_line" })).toBe(false);
  });

  it("디포커스나 확산 길이만 바뀌었으면 참이다", () => {
    expect(iso({ ...BASE, optics: { defocus: 150 } })).toBe(true);
    expect(iso({ ...BASE, diffusion_nm: 20 })).toBe(true);
  });

  // 문장은 정확한 기본 조건에서 잰 것이다(`compute/wasm.isofocal.test.ts`). step보다 작게 다른 값도
  // 컨투어를 수십 nm까지 옮긴다.
  it.each<[string, Scenario]>([
    ["도즈 0.996", { ...BASE, optics: { dose: 0.996 } }],
    ["CD 반 칸 위(50.5)", { ...BASE, cd_nm: 50.5 }],
    ["CD 50.4", { ...BASE, cd_nm: 50.4 }],
    ["CD 49.6", { ...BASE, cd_nm: 49.6 }],
    ["피치 100.001", { ...BASE, pitch_nm: 100.001 }],
    ["NA 1.204", { ...BASE, optics: { na: 1.204 } }],
    ["바깥쪽 시그마 0.701", { ...BASE, optics: { sigma_out: 0.701 } }],
  ])("%s처럼 한 칸보다 작게 다른 값은 기본값이 아니다", (_, scenario) => {
    expect(iso(scenario)).toBe(false);
  });

  it("바꿨다가 기본값과 같은 수로 되돌렸으면 참이다(부동소수 꼬리만 친다)", () => {
    expect(
      iso({
        ...BASE,
        pitch_nm: 100,
        cd_nm: 50,
        optics: {
          shape: "annular",
          sigma_out: 0.1 * 7,
          na: 1.2000000001,
          dose: 1.0000000001,
        },
      }),
    ).toBe(true);
  });

  it("지금 형태에 없는 컨트롤의 남은 값은 보지 않는다", () => {
    expect(iso({ ...BASE, optics: { pole_angle: 40 } })).toBe(true);
  });

  it("명세나 기본 형태를 아직 모르면(카탈로그 전) 거짓이다", () => {
    expect(iso(BASE, [])).toBe(false);
    // 치수의 명세가 없다: 프리셋의 카탈로그 전이다.
    expect(
      iso(
        BASE,
        SPECS.filter((s) => s.field !== "pitch" && s.field !== "cd"),
      ),
    ).toBe(false);
    // 광학의 명세가 없다.
    expect(
      iso(
        BASE,
        SPECS.filter((s) => s.field === "pitch" || s.field === "cd"),
      ),
    ).toBe(false);
    expect(isIsoFocal(BASE, SPECS, undefined, undefined)).toBe(false);
  });
});

describe("secondNote", () => {
  const pick = (
    at: Parameters<typeof secondNote>[0]["at"],
    show: "light" | "resist",
    hasPartNote = false,
    isoFocal = false,
  ) => secondNote({ at, show, hasPartNote, isoFocal });

  it("장비의 빛의 세기에서 조건이 참이면 안내다", () => {
    expect(pick("overview", "light", false, true)).toBe("isofocal");
    expect(pick("stage", "light", false, true)).toBe("isofocal");
  });

  it("장비의 빛의 세기에서 조건이 거짓이면 방향 주석이다", () => {
    expect(pick("overview", "light")).toBe("orientation");
  });

  it("장비의 레지스트 표시는 조건과 무관하게 레지스트의 두 문장이다", () => {
    expect(pick("overview", "resist")).toBe("resist");
    expect(pick("overview", "resist", false, true)).toBe("resist");
  });

  it("레지스트 표시에서는 부품의 설명이 있어도 레지스트의 두 문장이다", () => {
    expect(pick("laser", "resist", true)).toBe("resist");
    expect(pick("hood", "resist", true, true)).toBe("resist");
  });

  it("장비의 빛의 세기에서 부품의 설명이 있으면 설명이다", () => {
    expect(pick("laser", "light", true)).toBe("part");
    expect(pick("hood", "light", true, true)).toBe("part");
  });

  it("렌즈 정거장의 빛의 세기 표시는 조건과 무관하게 퓨필의 주석이다", () => {
    for (const hasPartNote of [false, true]) {
      for (const isoFocal of [false, true]) {
        expect(pick("lens", "light", hasPartNote, isoFocal)).toBe("pupil");
      }
    }
  });

  // 렌즈 정거장에서도 웨이퍼의 레지스트가 그려진다. 측벽의 한계(T-02.1-50)가 퓨필의 주석보다 앞선다.
  it("렌즈 정거장의 레지스트 표시는 조건과 무관하게 레지스트의 두 문장이다", () => {
    for (const hasPartNote of [false, true]) {
      for (const isoFocal of [false, true]) {
        expect(pick("lens", "resist", hasPartNote, isoFocal)).toBe("resist");
      }
    }
  });

  it("마스크 무늬는 표시와 조건과 무관하게 방향 주석이다", () => {
    for (const show of ["light", "resist"] as const) {
      for (const isoFocal of [false, true]) {
        expect(pick("mask", show, false, isoFocal)).toBe("orientation");
      }
    }
  });

  it("인쇄 패턴의 빛의 세기는 조건이 참이면 안내, 거짓이면 없다", () => {
    expect(pick("pattern", "light", false, true)).toBe("isofocal");
    expect(pick("pattern", "light")).toBeNull();
  });

  it("인쇄 패턴의 레지스트 표시는 조건과 무관하게 레지스트의 두 문장이다", () => {
    expect(pick("pattern", "resist")).toBe("resist");
    expect(pick("pattern", "resist", false, true)).toBe("resist");
  });

  it("웨이퍼와 노광 필드에는 둘째 줄의 주석이 없다", () => {
    for (const at of ["wafer", "field"] as const) {
      for (const show of ["light", "resist"] as const) {
        expect(pick(at, show, false, true)).toBeNull();
      }
    }
  });
});
