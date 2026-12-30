// 사라지는 바닥 원판과 1 m 격자(D-42 L4). 순수 함수라 three 없이 검사한다.

import { describe, expect, it } from "vitest";
import { FLOOR_FADE_START_M, FLOOR_GRID_M, FLOOR_RADIUS_M } from "./dimensions";
import { floorDisc, floorGrid } from "./floor";

type Point = [number, number, number];

function points(positions: Float32Array): Point[] {
  return Array.from({ length: positions.length / 3 }, (_, i) => [
    positions[i * 3],
    positions[i * 3 + 1],
    positions[i * 3 + 2],
  ]);
}

const radiusOf = ([x, , z]: Point) => Math.hypot(x, z);

describe("floorDisc", () => {
  const radius = 4;
  const segments = 32;
  const disc = floorDisc(radius, segments);
  const at = points(disc.positions);

  it("바닥(y = 0)의 원판이고 모든 삼각형이 위를 본다", () => {
    expect(disc.fade).toHaveLength(at.length);
    for (const [, y] of at) expect(y).toBe(0);
    expect(disc.indices.length % 3).toBe(0);
    expect(disc.indices.length).toBeGreaterThan(0);
    for (let i = 0; i < disc.indices.length; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => at[disc.indices[i + k]]);
      // (b - a) x (c - a)의 y
      const up = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
      expect(up).toBeGreaterThan(0);
    }
  });

  it("가장자리 고리의 계수는 모두 정확히 1이다", () => {
    const edge = at
      .map((p, i) => ({ r: radiusOf(p), fade: disc.fade[i] }))
      .filter(({ r }) => r > radius - 1e-4);
    expect(edge.length).toBeGreaterThanOrEqual(segments);
    for (const { fade } of edge) expect(fade).toBe(1);
  });

  it("장비의 발자국(중심에서 1.2 m 안)의 계수는 0이다", () => {
    expect(FLOOR_FADE_START_M).toBeGreaterThanOrEqual(1.2);
    const near = at
      .map((p, i) => ({ r: radiusOf(p), fade: disc.fade[i] }))
      .filter(({ r }) => r <= 1.2 + 1e-4);
    expect(near.length).toBeGreaterThan(segments);
    for (const { fade } of near) expect(fade).toBe(0);
  });

  it("계수는 반지름을 따라 줄지 않고, 흐림의 고리가 12칸 이상이다", () => {
    const rings = at
      .map((p, i) => ({ r: radiusOf(p), fade: disc.fade[i] }))
      .sort((a, b) => a.r - b.r);
    for (const [i, ring] of rings.slice(1).entries()) {
      expect(ring.fade).toBeGreaterThanOrEqual(rings[i].fade);
    }
    const steps = new Set(
      rings.filter((r) => r.fade > 0 && r.fade < 1).map((r) => r.fade),
    );
    expect(steps.size).toBeGreaterThanOrEqual(11);
  });

  it("반지름이 0 이하이거나 분할 수가 3보다 작으면 던진다", () => {
    expect(() => floorDisc(0, segments)).toThrow();
    expect(() => floorDisc(-1, segments)).toThrow();
    expect(() => floorDisc(Number.NaN, segments)).toThrow();
    expect(() => floorDisc(radius, 2)).toThrow();
  });
});

describe("floorGrid", () => {
  const radius = 4;
  const grid = floorGrid(radius, 1);
  const at = points(grid.positions);
  const lines = at.length / 2;
  const segment = (i: number) => [at[i * 2], at[i * 2 + 1]] as const;
  const indices = Array.from({ length: lines }, (_, i) => i);

  it("점 둘이 선분 하나이고 x나 z가 step의 배수인 직선 위에 있다", () => {
    expect(at.length % 2).toBe(0);
    expect(grid.fade).toHaveLength(at.length);
    for (const i of indices) {
      const [a, b] = segment(i);
      const alongZ = a[0] === b[0];
      expect(alongZ || a[2] === b[2]).toBe(true);
      expect(Number.isInteger(alongZ ? a[0] : a[2])).toBe(true);
      // 흐림이 선을 따라 변하도록 1 m보다 길게 두지 않는다.
      expect(Math.hypot(a[0] - b[0], a[2] - b[2])).toBeLessThanOrEqual(
        1 + 1e-4,
      );
    }
  });

  it("방향마다 직선이 일곱이고 0을 지나는 직선이 있다", () => {
    const offsets = (axis: 0 | 2) =>
      [
        ...new Set(
          indices
            .map(segment)
            .filter(([a, b]) => a[axis] === b[axis])
            .map(([a]) => a[axis]),
        ),
      ].sort((a, b) => a - b);
    expect(offsets(0)).toEqual([-3, -2, -1, 0, 1, 2, 3]);
    expect(offsets(2)).toEqual([-3, -2, -1, 0, 1, 2, 3]);
  });

  it("모든 끝점이 원 안이고 원 위의 끝점의 계수는 1이다", () => {
    let onCircle = 0;
    for (const [i, p] of at.entries()) {
      expect(radiusOf(p)).toBeLessThanOrEqual(radius + 1e-4);
      if (radiusOf(p) > radius - 1e-4) {
        onCircle += 1;
        expect(grid.fade[i]).toBe(1);
      }
    }
    // 직선 열넷의 양 끝
    expect(onCircle).toBe(28);
  });

  it("장면의 값(반지름과 간격)으로도 그린다", () => {
    expect(
      floorGrid(FLOOR_RADIUS_M, FLOOR_GRID_M).positions.length,
    ).toBeGreaterThan(0);
  });

  it("반지름이 0 이하이거나 step이 0 이하이면 던진다", () => {
    expect(() => floorGrid(0, 1)).toThrow();
    expect(() => floorGrid(-4, 1)).toThrow();
    expect(() => floorGrid(4, 0)).toThrow();
    expect(() => floorGrid(4, -1)).toThrow();
    expect(() => floorGrid(4, Number.NaN)).toThrow();
  });
});
