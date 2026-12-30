import { describe, expect, it } from "vitest";
import { passState } from "../render/pupil";
import { MAX_ORDERS, ORDER_LIMIT, orderSegments, selectOrders } from "./orders";

/** 차수마다 [m, n, x, y, amplitude, pass] */
const flat = (rows: [number, number, number][]) =>
  new Float32Array(rows.flatMap(([x, y, pass]) => [0, 0, x, y, 1, pass]));

const GEOMETRY = {
  reticle: [0, 1, 0],
  apertureCenter: [0, 0.6, 0],
  apertureMaxRadius: 0.17,
  naMax: 1.35,
  wafer: [0, 0.2, 0],
} as const;

const K = GEOMETRY.apertureMaxRadius / GEOMETRY.naMax;

/** 선분 배열을 점 둘의 목록으로 */
const segments = (list: number[]) =>
  Array.from({ length: list.length / 6 }, (_, i) => [
    list.slice(6 * i, 6 * i + 3),
    list.slice(6 * i + 3, 6 * i + 6),
  ]);

const near = (point: readonly number[], want: readonly number[]) =>
  want.every((v, i) => Math.abs(point[i] - v) < 1e-6);

describe("selectOrders", () => {
  it("중심에서 가까운 25개를 고르고 0차는 늘 든다", () => {
    // x가 -0.95부터 1까지 0.05 간격인 40개. 먼 것부터 준다.
    const rows = Array.from(
      { length: 40 },
      (_, i): [number, number, number] => [(20 - i) / 20, 0, 1],
    );
    const picked = selectOrders(flat(rows));
    expect(MAX_ORDERS).toBe(25);
    expect(picked).toHaveLength(25);
    expect(picked.some((o) => o.x === 0 && o.y === 0)).toBe(true);
    const farthest = Math.max(...picked.map((o) => Math.abs(o.x)));
    expect(farthest).toBeCloseTo(0.6, 6);
  });

  it("거리가 1.8보다 큰 차수를 버린다", () => {
    expect(ORDER_LIMIT).toBe(1.8);
    const picked = selectOrders(
      flat([
        [0, 0, 1],
        [1.75, 0, 0],
        [1.9, 0, 0],
        [1.5, 1.5, 0],
      ]),
    );
    expect(picked.map((o) => Math.hypot(o.x, o.y))).toEqual([0, 1.75]);
  });

  it("거리가 같으면 입력 순서다", () => {
    const picked = selectOrders(
      flat([
        [0, 0.5, 1],
        [-0.5, 0, 1],
        [0, 0, 1],
        [0.5, 0, 1],
        [0, -0.5, 1],
      ]),
    );
    expect(picked.map((o) => [o.x, o.y])).toEqual([
      [0, 0],
      [0, 0.5],
      [-0.5, 0],
      [0.5, 0],
      [0, -0.5],
    ]);
  });

  it("차수의 상태는 퓨필 뷰와 같은 passState다", () => {
    const passes = [1, 0.5, 0];
    const picked = selectOrders(flat(passes.map((p, i) => [i / 10, 0, p])));
    expect(picked.map((o) => o.state)).toEqual(passes.map(passState));
    expect(picked.map((o) => o.state)).toEqual(["full", "partial", "blocked"]);
  });
});

describe("orderSegments", () => {
  const pupil = (x: number, y: number) => [
    x * K,
    GEOMETRY.apertureCenter[1],
    -y * K,
  ];

  it("통과는 레티클-퓨필-웨이퍼가 solid다", () => {
    const out = orderSegments([{ x: 0.5, y: 0, state: "full" }], GEOMETRY);
    const [first, second] = segments(out.solid);
    expect(segments(out.solid)).toHaveLength(2);
    expect(near(first[0], GEOMETRY.reticle)).toBe(true);
    expect(near(first[1], pupil(0.5, 0))).toBe(true);
    expect(near(second[0], pupil(0.5, 0))).toBe(true);
    expect(near(second[1], GEOMETRY.wafer)).toBe(true);
    expect([out.thin, out.dashed, out.bars]).toEqual([[], [], []]);
    expect(out.symbols.map((s) => s.kind)).toEqual(["dot"]);
  });

  it("일부 통과는 퓨필까지 solid, 웨이퍼까지 thin이다", () => {
    const out = orderSegments([{ x: 0.5, y: 0, state: "partial" }], GEOMETRY);
    expect(segments(out.solid)).toHaveLength(1);
    expect(near(segments(out.solid)[0][1], pupil(0.5, 0))).toBe(true);
    expect(segments(out.thin)).toHaveLength(1);
    expect(near(segments(out.thin)[0][1], GEOMETRY.wafer)).toBe(true);
    expect([out.dashed, out.bars]).toEqual([[], []]);
    expect(out.symbols.map((s) => s.kind)).toEqual(["ring-dot"]);
  });

  it("막힘은 dashed와 가로 막대이고 웨이퍼로 가지 않는다", () => {
    const out = orderSegments([{ x: 1.5, y: 0, state: "blocked" }], GEOMETRY);
    expect([out.solid, out.thin]).toEqual([[], []]);
    expect(segments(out.dashed)).toHaveLength(1);
    expect(near(segments(out.dashed)[0][1], pupil(1.5, 0))).toBe(true);
    const [bar] = segments(out.bars);
    expect(segments(out.bars)).toHaveLength(1);
    // 가로(x)로만 뻗고 가운데가 퓨필 점이다.
    expect(bar[0][1]).toBeCloseTo(bar[1][1], 6);
    expect(bar[0][2]).toBeCloseTo(bar[1][2], 6);
    expect((bar[0][0] + bar[1][0]) / 2).toBeCloseTo(1.5 * K, 6);
    expect(bar[1][0]).toBeGreaterThan(bar[0][0]);
    expect(out.symbols.map((s) => s.kind)).toEqual(["ring"]);
  });

  it("x = naMax는 조리개의 가장 큰 반지름 위이고 +y는 뒤쪽(-z)이다", () => {
    const [right, back] = orderSegments(
      [
        { x: GEOMETRY.naMax, y: 0, state: "full" },
        { x: 0, y: 0.5, state: "full" },
      ],
      GEOMETRY,
    ).symbols;
    expect(right.position[0]).toBeCloseTo(GEOMETRY.apertureMaxRadius, 6);
    expect(right.position[2]).toBeCloseTo(0, 6);
    expect(back.position[2]).toBeCloseTo(-0.5 * K, 6);
    expect(back.position[2]).toBeLessThan(0);
  });
});
