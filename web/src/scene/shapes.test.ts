import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { type BufferGeometry, ExtrudeGeometry, ShapeGeometry } from "three";
import { beforeAll, describe, expect, it } from "vitest";
import type {
  ComputeResult,
  ResistResult,
  ResistState,
  Scenario,
} from "../compute/types";
import { computeView } from "../render/view";
import { compute, initSync, resist } from "../wasm-pkg/litho_wasm.js";
import { polygonArea, polygonsToShapes } from "./shapes";

// 코어의 폴리곤을 three의 Shape로 옮긴 것이 넓이를 지키는지 본다(D-27). 화면은 삼각 분할만 한다.

const here = dirname(fileURLToPath(import.meta.url));
const wasmPath = resolve(here, "../wasm-pkg/litho_wasm_bg.wasm");

type Polygons = Pick<
  ResistResult,
  "polygonPoints" | "ringOffsets" | "polygonRings"
>;

const UNIT = 100;

/** 폴리곤마다 고리의 목록. 첫 고리가 바깥이다. 첫 점은 되풀이하지 않는다. */
function polygons(list: [number, number][][][]): Polygons {
  const points: number[] = [];
  const rings = [0];
  const firsts = [0];
  for (const polygon of list) {
    for (const ring of polygon) {
      for (const [x, y] of ring) points.push(x, y);
      rings.push(points.length / 2);
    }
    firsts.push(rings.length - 1);
  }
  return {
    polygonPoints: new Float32Array(points),
    ringOffsets: new Uint32Array(rings),
    polygonRings: new Uint32Array(firsts),
  };
}

const square = (
  x: number,
  y: number,
  side: number,
  clockwise = false,
): [number, number][] => {
  const ring: [number, number][] = [
    [x, y],
    [x + side, y],
    [x + side, y + side],
    [x, y + side],
  ];
  return clockwise ? ring.reverse() : ring;
};

// 바깥 100 x 100에 구멍 20 x 20과 30 x 30, 그리고 떨어진 20 x 20. 감는 방향은 섞어 둔다.
const SAMPLE = polygons([
  [square(0, 0, 100, true), square(10, 10, 20), square(50, 50, 30, true)],
  [square(200, 0, 20)],
]);

/** 삼각 분할의 넓이 합(장면 단위) */
function triangleArea(geometry: BufferGeometry): number {
  const position = geometry.getAttribute("position");
  const index = geometry.index;
  if (!index) throw new Error("index가 없다");
  let sum = 0;
  for (let t = 0; t < index.count; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => index.getX(t + k));
    const cross =
      (position.getX(b) - position.getX(a)) *
        (position.getY(c) - position.getY(a)) -
      (position.getX(c) - position.getX(a)) *
        (position.getY(b) - position.getY(a));
    sum += Math.abs(cross) / 2;
  }
  return sum;
}

/** 폴리곤마다 삼각 분할의 넓이(nm^2)가 신발끈 넓이와 상대 1e-6 안에서 같다. */
function expectSameArea(source: Polygons) {
  const shapes = polygonsToShapes(source, UNIT);
  expect(shapes).toHaveLength(source.polygonRings.length - 1);
  shapes.forEach((shape, p) => {
    const area = triangleArea(new ShapeGeometry(shape)) * UNIT * UNIT;
    const expected = polygonArea(source, p);
    expect(expected).toBeGreaterThan(0);
    expect(Math.abs(area - expected) / expected, `폴리곤 ${p}`).toBeLessThan(
      1e-6,
    );
  });
  return shapes;
}

describe("polygonArea", () => {
  it("바깥에서 구멍을 뺀 신발끈 넓이(nm^2)이고 감는 방향과 무관하다", () => {
    expect(polygonArea(SAMPLE, 0)).toBe(100 * 100 - 20 * 20 - 30 * 30);
    expect(polygonArea(SAMPLE, 1)).toBe(20 * 20);
  });
});

describe("polygonsToShapes", () => {
  it("첫 고리가 바깥이고 나머지가 구멍이며 삼각형 넓이 합이 폴리곤의 넓이다", () => {
    const shapes = expectSameArea(SAMPLE);
    expect(shapes).toHaveLength(2);
    expect(shapes[0].holes).toHaveLength(2);
    expect(shapes[1].holes).toHaveLength(0);
  });

  it("점을 unitNm으로 나눠 x는 x, y는 y에 둔다", () => {
    const [, second] = polygonsToShapes(SAMPLE, UNIT);
    const points = second.getPoints().map((p) => [p.x, p.y]);
    expect(points.slice(0, 4)).toEqual([
      [2, 0],
      [2.2, 0],
      [2.2, 0.2],
      [2, 0.2],
    ]);
  });

  it("돌출한 높이가 depth 그대로이고 모서리를 둥글리지 않는다", () => {
    const [shape] = polygonsToShapes(SAMPLE, UNIT);
    const geometry = new ExtrudeGeometry(shape, {
      depth: 0.9,
      bevelEnabled: false,
    });
    geometry.computeBoundingBox();
    const box = geometry.boundingBox;
    expect([box?.min.x, box?.min.y, box?.min.z]).toEqual([0, 0, 0]);
    expect(box?.max.x).toBe(1);
    expect(box?.max.y).toBe(1);
    expect(box?.max.z).toBeCloseTo(0.9, 6);
  });
});

describe("코어가 만든 폴리곤", () => {
  beforeAll(() => {
    initSync({ module: readFileSync(wasmPath) });
  });

  /** 워커와 같은 창으로 읽는다. */
  function read(scenario: Scenario): Polygons & { state: ResistState } {
    const result = compute(scenario) as ComputeResult;
    if (!result.ok) throw new Error(JSON.stringify(result.violations));
    const { cx, cy, halfWidth } = computeView("roi", result.meta);
    const r = resist(
      cx - halfWidth,
      cx + halfWidth,
      cy - halfWidth,
      cy + halfWidth,
      result.meta.display_pixel_nm,
    );
    return {
      state: r.state,
      polygonPoints: r.polygon_points,
      ringOffsets: r.ring_offsets,
      polygonRings: r.polygon_rings,
    };
  }

  // 콘택은 도즈 1.0에서 열리지 않아(D-34) 구멍이 생기는 도즈로 읽는다.
  const scenarios: [string, Scenario][] = [
    ["밀집 L/S", { preset: "dense_ls" }],
    ["고립 라인", { preset: "iso_line" }],
    ["라인 엔드", { preset: "line_end" }],
    ["콘택 홀", { preset: "contact_array", optics: { dose: 1.5 } }],
    ["L 형상", { preset: "l_shape" }],
  ];

  it.each(scenarios)("%s의 삼각 분할 넓이가 폴리곤 넓이와 같다", (_, s) => {
    const source = read(s);
    expect(source.state).toBe("patterned");
    const shapes = expectSameArea(source);
    expect(shapes.length).toBeGreaterThan(0);
    if (s.preset === "contact_array") {
      expect(shapes.reduce((n, shape) => n + shape.holes.length, 0)).toBe(
        source.ringOffsets.length - 1 - shapes.length,
      );
      expect(shapes.some((shape) => shape.holes.length > 1)).toBe(true);
    }
  });
});
