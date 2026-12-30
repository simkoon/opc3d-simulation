import { describe, expect, it } from "vitest";
import { HEAVY_SOLID_POINTS, keepsSolid } from "./steady";

// 미리보기 동안 무거운 입체를 새로 만들지 않는 규칙(02.1-18). 형상을 만들지 않고 수만 본다.

const result = (points: number) => ({
  resist: { polygonPoints: new Float32Array(2 * points) },
});
const heavy = result(HEAVY_SOLID_POINTS + 1);
const light = result(HEAVY_SOLID_POINTS);

describe("keepsSolid", () => {
  it("미리보기의 무거운 결과는 앞의 입체를 둔다", () => {
    expect(keepsSolid(heavy, "preview", light)).toBe(true);
  });

  it("최종 결과는 늘 새로 만든다", () => {
    expect(keepsSolid(heavy, "final", light)).toBe(false);
  });

  it("가벼운 결과는 미리보기도 새로 만든다", () => {
    expect(keepsSolid(light, "preview", heavy)).toBe(false);
  });

  it("앞의 입체가 없거나 결과에 컨투어가 없으면 새 것을 그린다", () => {
    expect(keepsSolid(heavy, "preview", null)).toBe(false);
    expect(keepsSolid(heavy, "preview", { resist: null })).toBe(false);
    expect(keepsSolid({ resist: null }, "preview", light)).toBe(false);
    expect(keepsSolid(null, "preview", light)).toBe(false);
  });
});
