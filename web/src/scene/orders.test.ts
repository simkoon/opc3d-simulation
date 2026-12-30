import { describe, expect, it } from "vitest";
import type { SourceArc } from "../compute/types";
import {
  imagedOrders,
  outerRadius,
  passState,
  readOrders,
} from "../render/pupil";
import {
  MAX_ORDERS,
  ORDER_LIMIT,
  orderMarks,
  orderOutlines,
  orderSegments,
  outlineBands,
  pupilZone,
  selectOrders,
} from "./orders";
import { sourceOutlines } from "./source";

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

/** 코어의 `orders` 배열 모양. 차수 (m, n)의 자리는 간격의 배수이고 NA 1.35로 통과를 흉내 낸다. */
const coreOrders = (spacing: number, numbers: [number, number][]) =>
  new Float32Array(
    numbers.flatMap(([m, n]) => {
      const [x, y] = [m * spacing, n * spacing];
      return [m, n, x, y, 1, Math.hypot(x, y) <= 1.35 ? 1 : 0.5];
    }),
  );

const lines = (reach: number): [number, number][] =>
  Array.from({ length: 2 * reach + 1 }, (_, i) => [i - reach, 0]);

const grid = (reach: number): [number, number][] =>
  lines(reach).flatMap(([m]) =>
    lines(reach).map(([n]): [number, number] => [m, n]),
  );

const arc = (
  r_in: number,
  r_out: number,
  start_deg = 0,
  span_deg = 360,
): SourceArc => ({ r_in, r_out, start_deg, span_deg });

/** 방향 사인. NA 1.35에 σ를 곱한 값이다. */
const ANNULAR = [arc(0.945, 1.215)];
const SMALL_CIRCLE = [arc(0, 0.405)];
const SOURCES: [string, SourceArc[], number][] = [
  ["원형", [arc(0, 1.215)], 1],
  ["환형", ANNULAR, 2],
  ["다이폴", [arc(0.945, 1.215, -45, 90), arc(0.945, 1.215, 135, 90)], 2],
  [
    "쿼드러폴",
    [0, 90, 180, 270].map((at) => arc(0.945, 1.215, at + 25, 40)),
    4,
  ],
];

const at = (o: { x: number; y: number }) => `${o.x},${o.y}`;

const CASES = [
  {
    name: "기본 밀집 선과 환형",
    spacing: 1.608,
    flat: coreOrders(1.608, lines(2)),
    arcs: ANNULAR,
    images: 3,
    dots: 0,
  },
  {
    name: "피치 400 nm의 선",
    spacing: 0.4825,
    flat: coreOrders(0.4825, lines(5)),
    arcs: ANNULAR,
    images: 1,
    dots: 6,
  },
  {
    name: "상이 겹치는 콘택 격자",
    spacing: 1.608,
    flat: coreOrders(1.608, grid(2)),
    arcs: ANNULAR,
    images: 1,
    dots: 4,
  },
  {
    name: "상이 겹치지 않는 작은 원형 광원",
    spacing: 1.608,
    flat: coreOrders(1.608, grid(2)),
    arcs: SMALL_CIRCLE,
    images: 5,
    dots: 0,
  },
];

describe("orderMarks", () => {
  it.each(CASES)(
    "$name: 윤곽과 기호를 더하면 그리는 차수 전부이고 겹치지 않는다",
    ({ spacing, flat, arcs, images, dots }) => {
      const marks = orderMarks({ orders: flat, spacing }, arcs);
      expect([marks.images.length, marks.dots.length]).toEqual([images, dots]);
      const drawn = selectOrders(flat);
      expect(marks.images.length + marks.dots.length).toBe(drawn.length);
      const both = [...marks.images, ...marks.dots];
      expect(new Set(both.map(at)).size).toBe(both.length);
      expect(both.map(at).sort()).toEqual(drawn.map(at).sort());
      // 상태는 그대로 넘어온다.
      for (const mark of both) {
        expect(mark.state).toBe(drawn.find((o) => at(o) === at(mark))?.state);
      }
    },
  );

  it.each(CASES)(
    "$name: 윤곽을 그리는 차수는 2D의 imagedOrders 가운데 3D가 그리는 것이다",
    ({ spacing, flat, arcs }) => {
      const chosen = imagedOrders(
        readOrders(flat),
        spacing,
        outerRadius(arcs),
      ).map(at);
      const want = selectOrders(flat)
        .map(at)
        .filter((key) => chosen.includes(key));
      expect(
        orderMarks({ orders: flat, spacing }, arcs).images.map(at),
      ).toEqual(want);
    },
  );
});

/** 닫힌 꺾은선의 수: 선분의 끝이 그 고리의 첫 점이면 고리 하나가 끝난다. */
function loops(list: number[]): number {
  let count = 0;
  let first: number[] | null = null;
  for (const [a, b] of segments(list)) {
    first ??= a;
    if (near(b, first)) {
      count++;
      first = null;
    }
  }
  expect(first, "닫히지 않은 고리가 있다").toBeNull();
  return count;
}

const ORDERS = [
  { x: 0, y: 0, state: "full" },
  { x: 1.608, y: 0, state: "partial" },
  { x: 0, y: 0.8, state: "full" },
] as const;

describe("orderOutlines", () => {
  it.each(SOURCES)(
    "%s: 고리는 sourceOutlines의 점을 차수의 중심으로 옮긴 것이다",
    (_, arcs, rings) => {
      const out = orderOutlines(ORDERS, arcs, GEOMETRY);
      const [cx, cy, cz] = GEOMETRY.apertureCenter;
      const want = ORDERS.flatMap(({ x, y }) =>
        sourceOutlines(arcs, K).flatMap(({ outer, hole }) =>
          [outer, ...(hole ? [hole] : [])].flatMap((ring) =>
            ring.flatMap((p, i) =>
              [p, ring[(i + 1) % ring.length]].flatMap(([u, v]) => [
                // 웨이퍼 +y는 뒤쪽(-z)이다.
                cx + x * K + u,
                cy,
                cz - y * K - v,
              ]),
            ),
          ),
        ),
      );
      expect(out).toHaveLength(want.length);
      for (const [i, v] of want.entries()) expect(out[i]).toBeCloseTo(v, 9);
      expect(loops(out)).toBe(ORDERS.length * rings);
    },
  );

  it("호를 나누는 각을 두 배로 하면 원의 점이 절반이다", () => {
    const fine = orderOutlines(ORDERS, ANNULAR, GEOMETRY);
    const coarse = orderOutlines(ORDERS, ANNULAR, GEOMETRY, 10);
    expect(coarse.length).toBe(fine.length / 2);
    expect(loops(coarse)).toBe(loops(fine));
  });
});

describe("outlineBands", () => {
  const WIDTH = 0.004;

  it.each(SOURCES)(
    "%s: 윤곽의 선분마다 삼각형 둘이고 모든 점이 윤곽에서 폭 안에 있다",
    (_, arcs) => {
      const outlines = orderOutlines(ORDERS, arcs, GEOMETRY);
      const lines = segments(outlines);
      const band = outlineBands(outlines, WIDTH);
      // 선분 하나에 꼭짓점 여섯(좌표 열여덟 개)
      expect(band).toHaveLength(lines.length * 18);
      for (const [i, [a, b]] of lines.entries()) {
        const quad = Array.from({ length: 6 }, (_, k) =>
          band.slice(18 * i + 3 * k, 18 * i + 3 * k + 3),
        );
        for (const [x, y, z] of quad) {
          expect(y).toBeCloseTo(GEOMETRY.apertureCenter[1], 9);
          // 모서리의 점은 선분의 어느 끝에서 폭의 반 이상, 한계(반 폭의 2.5배) 이하로 떨어진다.
          const from = Math.min(
            Math.hypot(x - a[0], z - a[2]),
            Math.hypot(x - b[0], z - b[2]),
          );
          expect(from).toBeGreaterThanOrEqual(WIDTH / 2 - 1e-9);
          expect(from).toBeLessThanOrEqual(1.25 * WIDTH + 1e-9);
        }
      }
    },
  );

  it("이웃 선분은 모서리의 두 점을 함께 쓴다", () => {
    const band = outlineBands(
      orderOutlines(ORDERS.slice(0, 1), ANNULAR, GEOMETRY),
      WIDTH,
    );
    const vertex = (i: number) => band.slice(3 * i, 3 * i + 3);
    // 첫 선분의 끝(c, d)은 다음 선분의 시작(a, b)이다.
    expect(near(vertex(2), vertex(6))).toBe(true);
    expect(near(vertex(5), vertex(7))).toBe(true);
  });
});

describe("pupilZone", () => {
  const aperture = 0.17;
  const barrel = 0.222;

  it("조리개 안은 pass, 경통 안은 dim, 그 밖은 none이고 경계는 안쪽에 든다", () => {
    expect(
      [0, aperture, aperture + 1e-9, barrel, barrel + 1e-9].map((r) =>
        pupilZone(r, aperture, barrel),
      ),
    ).toEqual(["pass", "pass", "dim", "dim", "none"]);
  });

  /** 윤곽의 점마다의 구역 */
  function zones(x: number) {
    const na = GEOMETRY.naMax;
    const [cx, , cz] = GEOMETRY.apertureCenter;
    const out = orderOutlines([{ x, y: 0, state: "full" }], ANNULAR, GEOMETRY);
    return segments(out).map(([p]) =>
      pupilZone(Math.hypot(p[0] - cx, p[2] - cz), na * K, barrel),
    );
  }

  it("광원의 바깥 반지름이 NA보다 작은 0차는 모든 점이 pass다", () => {
    expect(new Set(zones(0))).toEqual(new Set(["pass"]));
  });

  it("중심이 NA의 세 배인 차수는 pass인 점이 없다", () => {
    const far = zones(3 * GEOMETRY.naMax);
    expect(far.length).toBeGreaterThan(0);
    expect(far).not.toContain("pass");
  });
});
