import { describe, expect, it } from "vitest";
import {
  formatAxisTick,
  formatCoord,
  formatDim,
  formatFactor,
  formatField,
  formatIntensity,
  formatLegendTick,
  formatLength,
  formatPercent,
  formatThreshold,
  formatTransmission,
} from "./format";
import { ko } from "./ko";
import { t } from "./t";

describe("format", () => {
  it("범례 눈금은 소수 1자리다", () => {
    expect(formatLegendTick(1)).toBe("1.0");
    expect(formatLegendTick(0.5)).toBe("0.5");
    expect(formatLegendTick(1.25)).toBe("1.3");
  });

  it("타일 크기는 0.1 nm까지 반올림하고 뒤의 0을 쓰지 않는다", () => {
    expect(formatLength(1920)).toBe("1920");
    expect(formatLength(1920.0000000000002)).toBe("1920");
    expect(formatLength(1200.5)).toBe("1200.5");
  });

  it("무차원 배율은 값 그대로이고 정수만 소수 1자리로 쓴다", () => {
    expect(formatFactor(1)).toBe("1.0");
    expect(formatFactor(0)).toBe("0.0");
    expect(formatFactor(0.95)).toBe("0.95");
    expect(formatFactor(1.05)).toBe("1.05");
  });

  it("강도는 소수 4자리다", () => {
    expect(formatIntensity(0.21344)).toBe("0.2134");
    expect(formatIntensity(1)).toBe("1.0000");
  });

  it("투과율은 소수 2자리다", () => {
    expect(formatTransmission(0.5)).toBe("0.50");
  });

  it("좌표는 소수 1자리이고 음수 부호는 U+2212다", () => {
    expect(formatCoord(-120.46)).toBe("\u2212120.5");
    expect(formatCoord(120.46)).toBe("120.5");
  });

  it("축 눈금은 정수이고 음수 부호는 U+2212다", () => {
    expect(formatAxisTick(-600)).toBe("\u2212600");
    expect(formatAxisTick(0)).toBe("0");
    expect(formatAxisTick(599.6)).toBe("600");
  });

  it("0으로 반올림되는 음수에는 부호를 붙이지 않는다", () => {
    expect(formatCoord(-0.01)).toBe("0.0");
    expect(formatAxisTick(-0.2)).toBe("0");
    expect(formatIntensity(-0)).toBe("0.0000");
  });

  it("치수는 입력값 그대로 보인다", () => {
    expect(formatDim(60)).toBe("60");
    expect(formatDim(60.5)).toBe("60.5");
    expect(formatDim(-5)).toBe("\u22125");
  });
});

describe("formatField", () => {
  it("자릿수가 있으면 맞추고, 더 자세한 값은 반올림하지 않는다", () => {
    expect(formatField(1.2, 2)).toBe("1.20");
    expect(formatField(0.6, 2)).toBe("0.60");
    expect(formatField(0.905, 2)).toBe("0.905");
    expect(formatField(1.2345, 2)).toBe("1.2345");
  });

  it("자릿수가 없으면 입력값 그대로다", () => {
    expect(formatField(60, null)).toBe("60");
    expect(formatField(60.5, null)).toBe("60.5");
  });

  it("음수 부호는 U+2212다", () => {
    expect(formatField(-200, null)).toBe("\u2212200");
    expect(formatField(-120.5, null)).toBe("\u2212120.5");
    expect(formatField(-0, null)).toBe("0");
    expect(formatField(-5, null)).toBe("\u22125");
    expect(formatField(-0.5, 2)).toBe("\u22120.50");
  });
});

describe("t", () => {
  it("app.title은 사전의 문자열을 돌려준다", () => {
    expect(t("app.title")).toBe("OPC 3D 리소그래피 시뮬레이션");
    expect(ko["app.title"]).toBe(t("app.title"));
  });

  it("사전에 없는 키는 타입 오류다", () => {
    // @ts-expect-error 사전에 없는 키
    const call = () => t("no.such.key");
    expect(call).toBeTypeOf("function");
  });
});

describe("임계값과 도즈", () => {
  it("임계값은 3자리, 임계선은 4자리, 도즈는 2자리다", () => {
    expect(formatThreshold(0.225)).toBe("0.225");
    expect(formatIntensity(0.225 / 1.1)).toBe("0.2045");
    expect(formatField(1, 2)).toBe("1.00");
    expect(formatField(1.25, 2)).toBe("1.25");
  });
});

describe("차수 통과 비율", () => {
  it("소수 1자리이고 0%와 100%는 정수다", () => {
    expect(formatPercent(0)).toBe("0%");
    expect(formatPercent(1)).toBe("100%");
    expect(formatPercent(0.311601)).toBe("31.2%");
    expect(formatPercent(0.048039)).toBe("4.8%");
    expect(formatPercent(0.5)).toBe("50.0%");
    expect(formatPercent(0.001)).toBe("0.1%");
    expect(formatPercent(0.999)).toBe("99.9%");
  });

  it("일부만 통과하는 비율은 0%나 100%로 읽히지 않는다", () => {
    expect(formatPercent(0.0001)).toBe("0.1% 미만");
    expect(formatPercent(0.99999)).toBe("99.9% 초과");
  });

  it("차수 묶음의 이름: 0인 쪽에는 ±를 붙이지 않는다", () => {
    expect(t("pupil.group.line", { m: 1 })).toBe("±1차");
    expect(t("pupil.group.grid", { m: 1, n: 0 })).toBe("(±1, 0)차");
    expect(t("pupil.group.grid", { m: 0, n: 1 })).toBe("(0, ±1)차");
    expect(t("pupil.group.grid", { m: 2, n: 1 })).toBe("(±2, ±1)차");
  });
});
