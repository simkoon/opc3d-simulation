import { describe, expect, it } from "vitest";
import type { ControlSpec, LithoError, Violation } from "../compute/types";
import { errorKey, violationMessage } from "./errors";
import { fieldKey } from "./fields";
import { ko } from "./ko";

// 코어의 카탈로그가 주는 모양. 문장은 단위와 자릿수를 여기서 찾는다.
const dim = (field: "pitch" | "cd"): ControlSpec => ({
  field,
  default: 0,
  min: 0,
  max: 0,
  step: 1,
  unit: "nm",
  digits: null,
});
const specs: ControlSpec[] = [
  dim("pitch"),
  dim("cd"),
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
];

// 코어의 코드 유니온이 늘면 이 객체가 컴파일 오류를 낸다(소진 검사).
const allCodes: Record<LithoError["code"], true> = {
  cd_not_less_than_pitch: true,
  out_of_range: true,
  not_finite: true,
  pixel_too_coarse: true,
  isolated_tile_too_small: true,
  grid_too_large: true,
  overlapping_features: true,
  sigma_in_not_less_than_sigma_out: true,
};

const samples: Violation[] = [
  {
    field: "cd",
    error: {
      code: "cd_not_less_than_pitch",
      params: { cd_nm: 120, pitch_nm: 120 },
    },
  },
  {
    field: "cd",
    error: {
      code: "out_of_range",
      params: { field: "cd", value: 5, min: 10, max: 800 },
    },
  },
  { field: "pitch", error: { code: "not_finite", params: { field: "pitch" } } },
  {
    field: null,
    error: {
      code: "pixel_too_coarse",
      params: {
        axis: "x",
        pixel_nm: 40.96,
        max_pixel_nm: 35.7407,
        na: 1.35,
        lambda_nm: 193,
      },
    },
  },
  {
    field: null,
    error: {
      code: "isolated_tile_too_small",
      params: { tile_nm: 2048, min_tile_nm: 4000 },
    },
  },
  {
    field: null,
    error: { code: "grid_too_large", params: { n: 600, max_n: 512 } },
  },
  {
    field: null,
    error: { code: "overlapping_features", params: { a: 0, b: 1 } },
  },
  {
    field: "sigma_in",
    error: {
      code: "sigma_in_not_less_than_sigma_out",
      params: { sigma_in: 0.9, sigma_out: 0.8, min_difference: 0.01 },
    },
  },
];

describe("errorKey", () => {
  it("코어의 8개 오류 코드 각각이 사전에 있는 키로 간다", () => {
    const codes = Object.keys(allCodes) as LithoError["code"][];
    expect(codes).toHaveLength(8);
    for (const code of codes) {
      expect(errorKey(code)).toBe(`error.${code}`);
      expect(errorKey(code) in ko, code).toBe(true);
    }
  });

  it("알 수 없는 코드는 error.unknown으로 간다", () => {
    expect(errorKey("something_new" as LithoError["code"])).toBe(
      "error.unknown",
    );
  });
});

describe("violationMessage", () => {
  it("모든 코드가 비어 있지 않은 문장이 되고 params의 숫자가 들어간다", () => {
    for (const v of samples) {
      const text = violationMessage(v, specs);
      expect(text.length, v.error.code).toBeGreaterThan(10);
      expect(text).not.toMatch(/undefined|NaN|\[object/);
    }
  });

  it("cd_not_less_than_pitch 문장은 두 값과 고치는 방법을 담는다", () => {
    expect(violationMessage(samples[0], specs)).toBe(
      "CD 120 nm, 피치 120 nm: CD는 피치보다 작아야 합니다. CD를 줄이거나 피치를 늘리세요.",
    );
  });

  it("확산 길이의 범위 위반도 같은 문장이고 단위는 nm다", () => {
    const text = violationMessage(
      {
        field: "diffusion",
        error: {
          code: "out_of_range",
          params: { field: "diffusion", value: 999, min: 0, max: 50 },
        },
      },
      specs,
    );
    expect(fieldKey("diffusion")).toBe("field.diffusion");
    expect(text).toBe(
      "확산 길이 999 nm: 허용 범위(0~50 nm) 밖입니다. 범위 안의 값으로 바꾸세요.",
    );
  });

  it("out_of_range 문장에 params의 min과 max가 들어가고 다른 숫자는 만들어 내지 않는다", () => {
    const text = violationMessage(samples[1], specs);
    expect(text).toBe(
      "CD 5 nm: 허용 범위(10~800 nm) 밖입니다. 범위 안의 값으로 바꾸세요.",
    );
    // params를 바꾸면 문장의 범위도 따라 바뀐다(범위 상수가 TypeScript에 없다는 증거).
    const other = violationMessage(
      {
        field: "pitch",
        error: {
          code: "out_of_range",
          params: { field: "pitch", value: 59, min: 61, max: 999 },
        },
      },
      specs,
    );
    expect(other).toContain("61~999");
    expect(other).toContain("피치 59 nm");
  });

  it("not_finite 문장은 숫자를 입력하라고 안내한다", () => {
    expect(violationMessage(samples[2], specs)).toBe(
      "피치: 숫자를 입력해 주세요.",
    );
  });

  it("픽셀 크기는 소수 2자리까지만 보인다", () => {
    expect(violationMessage(samples[3], specs)).toContain("계산 픽셀 40.96 nm");
    expect(violationMessage(samples[3], specs)).toContain("35.74 nm");
  });

  it("out_of_range의 입력값은 반올림하지 않고 그대로 보인다", () => {
    const outOfRange = (value: number): string =>
      violationMessage(
        {
          field: "pitch",
          error: {
            code: "out_of_range",
            params: { field: "pitch", value, min: 60, max: 1000 },
          },
        },
        specs,
      );
    const below = outOfRange(59.996);
    expect(below).toContain("피치 59.996 nm");
    expect(below).not.toContain("피치 60 nm");
    const above = outOfRange(1000.004);
    expect(above).toContain("피치 1000.004 nm");
    expect(above).not.toContain("피치 1000 nm");
  });

  it("cd_not_less_than_pitch의 두 입력값은 다르게 보인다", () => {
    const text = violationMessage(
      {
        field: "cd",
        error: {
          code: "cd_not_less_than_pitch",
          params: { cd_nm: 120.004, pitch_nm: 120 },
        },
      },
      specs,
    );
    expect(text).toContain("CD 120.004 nm, 피치 120 nm");
  });

  it("알 수 없는 코드는 코드 이름이 든 error.unknown 문장이 된다", () => {
    const text = violationMessage(
      {
        field: null,
        error: { code: "something_new", params: {} },
      } as unknown as Violation,
      specs,
    );
    expect(text).toContain("알 수 없는 오류");
    expect(text).toContain("(코드: something_new)");
  });
});

describe("violationMessage: 단위가 없는 컨트롤", () => {
  it("NA 위반은 nm 없이 두 자리로 적는다", () => {
    const text = violationMessage(
      {
        field: "na",
        error: {
          code: "out_of_range",
          params: { field: "na", value: 1.36, min: 0.6, max: 1.35 },
        },
      },
      specs,
    );
    expect(text).toBe(
      "NA 1.36: 허용 범위(0.60~1.35) 밖입니다. 범위 안의 값으로 바꾸세요.",
    );
  });
});

describe("violationMessage: 조명", () => {
  const outOfRange = (
    field: "sigma_out" | "pole_angle",
    value: number,
    min: number,
    max: number,
  ): Violation => ({
    field,
    error: { code: "out_of_range", params: { field, value, min, max } },
  });

  it("두 시그마의 차가 모자라면 두 값과 코어가 준 하한을 적고 고치는 방법을 말한다", () => {
    const last = samples[samples.length - 1];
    expect(violationMessage(last, specs)).toBe(
      "안쪽 시그마 0.90, 바깥쪽 시그마 0.80: 안쪽이 바깥쪽보다 0.01 이상 작아야 합니다. 안쪽을 줄이거나 바깥쪽을 늘리세요.",
    );
    // 하한은 오류에 실린 값이고, 두 자리보다 자세한 값은 반올림하지 않는다.
    const close: Violation = {
      field: "sigma_in",
      error: {
        code: "sigma_in_not_less_than_sigma_out",
        params: { sigma_in: 0.89, sigma_out: 0.895, min_difference: 0.02 },
      },
    };
    expect(violationMessage(close, specs)).toBe(
      "안쪽 시그마 0.89, 바깥쪽 시그마 0.895: 안쪽이 바깥쪽보다 0.02 이상 작아야 합니다. 안쪽을 줄이거나 바깥쪽을 늘리세요.",
    );
  });

  it("바깥쪽 시그마는 원형에서만 시그마라고 부른다", () => {
    const v = outOfRange("sigma_out", 1, 0.3, 0.95);
    expect(violationMessage(v, specs, "annular")).toBe(
      "바깥쪽 시그마 1.00: 허용 범위(0.30~0.95) 밖입니다. 범위 안의 값으로 바꾸세요.",
    );
    expect(violationMessage(v, specs, "conventional")).toBe(
      "시그마 1.00: 허용 범위(0.30~0.95) 밖입니다. 범위 안의 값으로 바꾸세요.",
    );
    expect(
      violationMessage(
        {
          field: "sigma_out",
          error: { code: "not_finite", params: { field: "sigma_out" } },
        },
        specs,
        "conventional",
      ),
    ).toBe("시그마: 숫자를 입력해 주세요.");
  });

  it("열림각은 nm가 아니라 도로 적는다", () => {
    expect(violationMessage(outOfRange("pole_angle", 100, 15, 90), specs)).toBe(
      "극 열림각 100°: 허용 범위(15~90°) 밖입니다. 범위 안의 값으로 바꾸세요.",
    );
  });
});

describe("violationMessage: 디포커스", () => {
  const defocus = (value: number): Violation => ({
    field: "defocus",
    error: {
      code: "out_of_range",
      params: { field: "defocus", value, min: -200, max: 200 },
    },
  });

  it("범위의 음수 부호는 U+2212이고 단위는 nm다", () => {
    expect(violationMessage(defocus(201), specs)).toBe(
      "디포커스 201 nm: 허용 범위(\u2212200~200 nm) 밖입니다. 범위 안의 값으로 바꾸세요.",
    );
    expect(violationMessage(defocus(-200.5), specs)).toContain(
      "디포커스 \u2212200.5 nm",
    );
  });

  it("숫자가 아니면 이름과 함께 숫자를 입력하라고 한다", () => {
    expect(
      violationMessage(
        {
          field: "defocus",
          error: { code: "not_finite", params: { field: "defocus" } },
        },
        specs,
      ),
    ).toBe("디포커스: 숫자를 입력해 주세요.");
  });
});

describe("도즈의 위반 문장", () => {
  it("단위 없이 값과 범위를 두 자리로 적는다", () => {
    const text = violationMessage(
      {
        field: "dose",
        error: {
          code: "out_of_range",
          params: { field: "dose", value: 1.6, min: 0.5, max: 1.5 },
        },
      },
      specs,
    );
    expect(text).toBe(
      "도즈 1.60: 허용 범위(0.50~1.50) 밖입니다. 범위 안의 값으로 바꾸세요.",
    );
  });
});
