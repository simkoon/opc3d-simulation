import { describe, expect, it } from "vitest";
import type { CutPosition } from "../compute/types";
import { clampCut, cutRange } from "./cutline";

// 컷라인은 지금 보이는 영역 안에 있다(02-UI-SPEC "컷라인"의 움직이는 범위).
const view = { cx: 100, cy: -50, halfWidth: 600 };
const horizontal = (position_nm: number): CutPosition => ({
  orientation: "horizontal",
  position_nm,
});
const vertical = (position_nm: number): CutPosition => ({
  orientation: "vertical",
  position_nm,
});

describe("cutRange", () => {
  it("가로선은 표시 영역의 x, 세로선은 y의 양 끝이다", () => {
    expect(cutRange(horizontal(0), view)).toEqual([-500, 700]);
    expect(cutRange(vertical(0), view)).toEqual([-650, 550]);
  });
});

describe("clampCut", () => {
  it("영역 안의 위치는 그대로다", () => {
    expect(clampCut(horizontal(250), view)).toEqual(horizontal(250));
    expect(clampCut(vertical(-500), view)).toEqual(vertical(-500));
  });

  it("가로선의 y는 표시 영역의 y 끝으로 당긴다", () => {
    expect(clampCut(horizontal(9999), view)).toEqual(horizontal(550));
    expect(clampCut(horizontal(-9999), view)).toEqual(horizontal(-650));
  });

  it("세로선의 x는 표시 영역의 x 끝으로 당긴다", () => {
    expect(clampCut(vertical(9999), view)).toEqual(vertical(700));
    expect(clampCut(vertical(-9999), view)).toEqual(vertical(-500));
  });
});
