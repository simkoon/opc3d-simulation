import { describe, expect, it } from "vitest";
import {
  formatAxisTick,
  formatCoord,
  formatDim,
  formatIntensity,
  formatTransmission,
} from "./format";
import { ko } from "./ko";
import { t } from "./t";

describe("format", () => {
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
