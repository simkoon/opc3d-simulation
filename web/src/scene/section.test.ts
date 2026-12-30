import { describe, expect, it } from "vitest";
import type { CutPosition } from "../compute/types";
import { poseToLookAt, sectionPose } from "./controls";
import {
  capRects,
  type Rect3,
  SUBSTRATE_DEPTH_NM,
  sectionPlane,
  substrateCap,
} from "./section";

// 단면의 배치(SCN-04, D-27). 구간은 코어가 컷라인 위에서 준 것이고 여기서는 자리에 놓기만 한다.

const UNIT = 100;
const horizontal = (y: number): CutPosition => ({
  orientation: "horizontal",
  position_nm: y,
});
const vertical = (x: number): CutPosition => ({
  orientation: "vertical",
  position_nm: x,
});

/** 평면까지의 부호 있는 거리(three의 `Plane` 규약). 음수면 잘린다. */
function distance(
  { normal, constant }: ReturnType<typeof sectionPlane>,
  [x, y, z]: readonly number[],
): number {
  return normal[0] * x + normal[1] * y + normal[2] * z + constant;
}

/** 사각형의 축 `axis`가 덮는 범위 */
const span = (rect: Rect3, axis: 0 | 1 | 2) => {
  const values = rect.map((p) => p[axis]);
  return [Math.min(...values), Math.max(...values)];
};

const BASE = {
  target: [0, 0, 0] as [number, number, number],
  azimuthDeg: 0,
  lookDownDeg: 45,
  distance: 10,
};

describe("sectionPlane", () => {
  it.each([
    ["가로", horizontal(60)],
    ["세로", vertical(-30)],
  ] as const)("%s 컷은 카메라가 서는 쪽의 반을 자른다", (_, cut) => {
    const plane = sectionPlane(cut, UNIT);
    const { position } = poseToLookAt(sectionPose(BASE, cut.orientation));
    expect(distance(plane, position)).toBeLessThan(0);
  });

  it("가로 컷(y = y0)은 y < y0인 앞쪽을 자르고 뒤쪽을 남긴다", () => {
    const plane = sectionPlane(horizontal(60), UNIT);
    // 장면의 z는 -y다.
    expect(distance(plane, [0, 0, -0.5])).toBeLessThan(0);
    expect(distance(plane, [0, 0, -0.7])).toBeGreaterThan(0);
    expect(distance(plane, [3, 0.5, -0.6])).toBeCloseTo(0, 12);
  });

  it("세로 컷(x = x0)은 x < x0인 쪽을 자른다", () => {
    const plane = sectionPlane(vertical(-30), UNIT);
    expect(distance(plane, [-0.4, 0, 0])).toBeLessThan(0);
    expect(distance(plane, [-0.2, 0, 0])).toBeGreaterThan(0);
    expect(distance(plane, [-0.3, 0.5, 7])).toBeCloseTo(0, 12);
  });
});

describe("capRects", () => {
  it("납작한 from, to 쌍마다 사각형 하나이고 컷 평면 위에 선다", () => {
    const rects = capRects(
      Float32Array.of(-60, 0, 60, 120),
      horizontal(40),
      90,
      UNIT,
    );
    expect(rects).toHaveLength(2);
    const xs = rects.map((r) => span(r, 0));
    expect(xs[0][0]).toBeCloseTo(-0.6, 6);
    expect(xs[0][1]).toBeCloseTo(0, 6);
    expect(xs[1][0]).toBeCloseTo(0.6, 6);
    expect(xs[1][1]).toBeCloseTo(1.2, 6);
    for (const rect of rects) {
      expect(span(rect, 1)).toEqual([0, 0.9]);
      for (const p of rect) expect(p[2]).toBeCloseTo(-0.4, 12);
    }
  });

  it("세로 컷의 구간은 웨이퍼의 y를 따라 놓인다", () => {
    const [rect] = capRects(Float32Array.of(-60, 30), vertical(20), 90, UNIT);
    for (const p of rect) expect(p[0]).toBeCloseTo(0.2, 12);
    const [lo, hi] = span(rect, 2);
    expect(lo).toBeCloseTo(-0.3, 6);
    expect(hi).toBeCloseTo(0.6, 6);
  });

  it("길이 2는 구간 하나다", () => {
    expect(
      capRects(Float32Array.of(-60, 0), horizontal(0), 90, UNIT),
    ).toHaveLength(1);
  });

  it("구간이 없으면 빈 목록이다", () => {
    expect(capRects(Float32Array.of(), horizontal(0), 90, UNIT)).toEqual([]);
  });

  it("합치거나 나누지 않고 입력의 쌍 순서대로다", () => {
    // 맞닿은 두 구간도 둘이다.
    const intervals = Float32Array.of(100, 200, -200, -100, -100, 0);
    const rects = capRects(intervals, horizontal(0), 90, UNIT);
    expect(rects).toHaveLength(intervals.length / 2);
    rects.forEach((rect, i) => {
      expect(span(rect, 0)).toEqual([
        intervals[2 * i] / UNIT,
        intervals[2 * i + 1] / UNIT,
      ]);
    });
  });
});

describe("substrateCap", () => {
  const window = [-300, 500, -100, 700] as const;

  it("창의 컷 방향 전체이고 0에서 기판의 그림 깊이까지다", () => {
    const along = substrateCap(window, horizontal(50), UNIT);
    expect(span(along, 0)).toEqual([-3, 5]);
    expect(span(along, 1)).toEqual([-SUBSTRATE_DEPTH_NM / UNIT, 0]);
    expect(span(along, 2)).toEqual([-0.5, -0.5]);

    const across = substrateCap(window, vertical(50), UNIT);
    expect(span(across, 0)).toEqual([0.5, 0.5]);
    expect(span(across, 2)).toEqual([-7, 1]);
  });
});
