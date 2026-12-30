import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type BufferGeometry,
  ExtrudeGeometry,
  ShapeGeometry,
  Vector3,
} from "three";
import { beforeAll, describe, expect, it } from "vitest";
import type {
  ComputeResult,
  ResistResult,
  ResistState,
  Scenario,
} from "../compute/types";
import { computeView } from "../render/view";
import { compute, initSync, resist } from "../wasm-pkg/litho_wasm.js";
import {
  extrudeResist,
  polygonArea,
  polygonsToShapes,
  slabRect,
} from "./shapes";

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

/** 압출한 형상의 삼각형마다 꼭짓점 셋, 단위 법선, 넓이(장면 단위) */
function faces(geometry: BufferGeometry) {
  const position = geometry.getAttribute("position");
  const index = geometry.index;
  const count = index ? index.count : position.count;
  const at = (i: number) => {
    const v = index ? index.getX(i) : i;
    return new Vector3(position.getX(v), position.getY(v), position.getZ(v));
  };
  return Array.from({ length: count / 3 }, (_, t) => {
    const [a, b, c] = [at(3 * t), at(3 * t + 1), at(3 * t + 2)];
    const normal = b.clone().sub(a).cross(c.clone().sub(a));
    const area = normal.length() / 2;
    return { points: [a, b, c], normal: normal.normalize(), area };
  });
}

/** 법선이 위(+y)인 삼각형의 넓이 합 */
const topArea = (geometry: BufferGeometry) =>
  faces(geometry)
    .filter((f) => f.normal.y > 0.999)
    .reduce((sum, f) => sum + f.area, 0);

describe("extrudeResist", () => {
  const one = polygons([[square(0, 0, 100)]]);

  it("두께만큼 +y로 서고 바닥이 0이며 윗면의 넓이가 폴리곤의 넓이다", () => {
    const geometry = extrudeResist(one, 90, UNIT);
    if (!geometry) throw new Error("형상이 없다");
    geometry.computeBoundingBox();
    const box = geometry.boundingBox;
    expect(box?.min.y).toBeCloseTo(0, 6);
    expect(box?.max.y).toBeCloseTo(0.9, 6);
    // 웨이퍼의 +y는 장면의 -z다.
    expect(box?.min.z).toBeCloseTo(-1, 6);
    expect(box?.max.z).toBeCloseTo(0, 6);
    expect(topArea(geometry)).toBeCloseTo(1, 6);
  });

  it("구멍을 뺀 넓이가 윗면의 넓이다", () => {
    const geometry = extrudeResist(SAMPLE, 90, UNIT);
    if (!geometry) throw new Error("형상이 없다");
    const expected = (polygonArea(SAMPLE, 0) + polygonArea(SAMPLE, 1)) / 1e4;
    expect(Math.abs(topArea(geometry) - expected) / expected).toBeLessThan(
      1e-6,
    );
  });

  it("측벽은 수직이고 높이는 0과 두께뿐이다", () => {
    const geometry = extrudeResist(SAMPLE, 90, UNIT);
    if (!geometry) throw new Error("형상이 없다");
    const all = faces(geometry);
    const sides = all.filter((f) => Math.abs(f.normal.y) < 0.999);
    expect(sides.length).toBeGreaterThan(0);
    for (const face of sides)
      expect(Math.abs(face.normal.y)).toBeLessThan(1e-6);
    for (const { points } of all) {
      for (const { y } of points) {
        expect(Math.min(Math.abs(y), Math.abs(y - 0.9))).toBeLessThan(1e-6);
      }
    }
    // 재질 그룹 0이 윗면과 아랫면, 1이 옆면이다(화면이 색을 나눠 준다).
    expect([...new Set(geometry.groups.map((g) => g.materialIndex))]).toEqual([
      0, 1,
    ]);
  });

  it("폴리곤이 없으면 null이다", () => {
    expect(extrudeResist(polygons([]), 90, UNIT)).toBeNull();
  });
});

describe("slabRect", () => {
  it("창 전체를 덮는 두께만큼의 평평한 판이다", () => {
    expect(slabRect([-100, 500, -200, 400], 90, UNIT)).toEqual({
      size: [6, 0.9, 6],
      center: [2, 0.45, -1],
    });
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
