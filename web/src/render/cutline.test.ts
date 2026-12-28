import { describe, expect, it } from "vitest";
import type { CutPosition } from "../compute/types";
import {
  clampCut,
  cursorOnCut,
  cutDistancePx,
  cutRange,
  draggedPosition,
  overSpans,
} from "./cutline";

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

// 플롯 300px이 1200 nm를 덮는다: 1px = 4 nm. 화면의 위가 +y다.
const centered = { cx: 0, cy: 0, halfWidth: 600 };

describe("cutDistancePx", () => {
  it("가로선까지는 세로 px, 세로선까지는 가로 px이다", () => {
    // 가로선 y = 100은 위에서 125px, 세로선 x = 100은 왼쪽에서 175px이다.
    expect(cutDistancePx(horizontal(100), centered, 300, 10, 137)).toBe(12);
    expect(cutDistancePx(vertical(100), centered, 300, 165, 250)).toBe(10);
  });
});

describe("draggedPosition", () => {
  it("잡은 자리에서 움직인 만큼 옮기고 1 nm로 맞춘다. 가로선은 위가 +, 세로선은 오른쪽이 +다", () => {
    expect(draggedPosition(horizontal(100), centered, 300, 50, 0)).toBe(100);
    expect(draggedPosition(horizontal(100), centered, 300, 0, -25)).toBe(200);
    expect(draggedPosition(horizontal(100), centered, 300, 0, 0.1)).toBe(100);
    expect(draggedPosition(vertical(100), centered, 300, -25, 40)).toBe(0);
    expect(draggedPosition(vertical(100), centered, 334, 10, 0)).toBe(136);
  });
});

describe("cursorOnCut", () => {
  it("가로선이면 y를, 세로선이면 x를 컷라인의 자리로 바꾼다", () => {
    const cursor = { xNm: 11, yNm: 22 };
    expect(cursorOnCut(cursor, horizontal(7))).toEqual({ xNm: 11, yNm: 7 });
    expect(cursorOnCut(cursor, vertical(7))).toEqual({ xNm: 7, yNm: 22 });
  });
});

describe("overSpans: 색 범위를 넘는 구간", () => {
  it("넘는 곳이 없으면 비어 있고, 상한과 같은 값은 넘은 것이 아니다", () => {
    expect(overSpans([0, 1, 1.2, 1], 1.2)).toEqual([]);
  });

  it("양 끝은 꺾은선이 상한을 지나는 자리다", () => {
    expect(overSpans([0, 2, 0], 1)).toEqual([[0.5, 1.5]]);
    expect(overSpans([0, 2, 2, 0, 0, 4, 0], 1)).toEqual([
      [0.5, 2.5],
      [4.25, 5.75],
    ]);
  });

  it("처음이나 끝에서 넘어 있으면 그 표본에서 시작하고 끝난다", () => {
    expect(overSpans([2, 0, 2], 1)).toEqual([
      [0, 0.5],
      [1.5, 2],
    ]);
    expect(overSpans([2, 2], 1)).toEqual([[0, 1]]);
  });
});
