// 2D와 3D의 방향이 같은가(02.1-17, T-02.1-47). 거울이나 90도 회전은 대칭인 패턴(선, 콘택 배열)에서는
// 보이지 않아, L 형상의 실제 계산 결과로 본다(PITFALLS "2D와 3D가 거울/회전", 02.1-RESEARCH Pitfall 3).
//
// 화면의 픽셀이 아니라 배열과 변환을 본다(02.1-UI-SPEC "Testability"). 픽셀은 GPU와 드라이버마다 다르고,
// 여기서 틀릴 수 있는 것은 셋뿐이다: 텍스처의 행과 잘라 보는 영역, 선을 놓는 좌표 변환, 카메라의 위쪽.

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PerspectiveCamera, PlaneGeometry, Vector3 } from "three";
import { beforeAll, describe, expect, it } from "vitest";
import type { ComputeResult, Meta } from "../compute/types";
import { computeView } from "../render/view";
import { compute, initSync, resist } from "../wasm-pkg/litho_wasm.js";
import {
  FOV_DEG,
  poseToLookAt,
  stationPose,
  topPose,
  type WindowNm,
} from "./controls";
import { LAYER, UNIT_NM, uvToScene, waferToScene, windowUv } from "./coords";
import { contourSegments } from "./pattern";
import { projectPoint } from "./project";
import { coverageBytes, roiTransform } from "./textures";

const here = dirname(fileURLToPath(import.meta.url));
const wasmPath = resolve(here, "../wasm-pkg/litho_wasm_bg.wasm");

interface Contour {
  line_points: Float32Array;
  line_offsets: Uint32Array;
  target_points: Float32Array;
  target_offsets: Uint32Array;
}

type Point = [number, number];

let meta: Meta;
let mask: Float32Array;
let contour: Contour;

beforeAll(() => {
  initSync({ module: readFileSync(wasmPath) });
  const result = compute({ preset: "l_shape" }) as ComputeResult;
  if (!result.ok || !result.mask) throw new Error("L 형상을 계산하지 못했다");
  ({ meta, mask } = result);
  const { cx, cy, halfWidth } = computeView("roi", meta);
  contour = resist(
    cx - halfWidth,
    cx + halfWidth,
    cy - halfWidth,
    cy + halfWidth,
    meta.display_pixel_nm,
  ) as Contour;
});

const pairs = (points: Float32Array): Point[] =>
  Array.from({ length: points.length / 2 }, (_, i) => [
    points[2 * i],
    points[2 * i + 1],
  ]);

/** 점이 닫힌 다각형 안인가(홀짝 규칙) */
function inside([x, y]: Point, polygon: Point[]): boolean {
  let odd = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [ax, ay] = polygon[i];
    const [bx, by] = polygon[j];
    if (ay > y !== by > y && x < ax + ((y - ay) * (bx - ax)) / (by - ay)) {
      odd = !odd;
    }
  }
  return odd;
}

/** 상자의 가운데 */
function boxCenter(points: Point[]): Point {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  return [
    (Math.min(...xs) + Math.max(...xs)) / 2,
    (Math.min(...ys) + Math.max(...ys)) / 2,
  ];
}

/**
 * L의 두 팔의 끝 안쪽 점. 타깃 윤곽의 가장 위(+y) 모서리와 가장 오른쪽(+x) 모서리의 가운데에서 그
 * 모서리 길이의 반만큼 안으로 들어간다. 숫자를 박지 않는다.
 */
function armPoints(target: Point[]): { p1: Point; p2: Point } {
  const edges = target.slice(0, -1).map((a, i) => [a, target[i + 1]] as const);
  const farthest = (axis: 0 | 1) =>
    edges
      .filter(([a, b]) => a[axis] === b[axis])
      .reduce((best, edge) => (edge[0][axis] > best[0][axis] ? edge : best));
  const tip = (axis: 0 | 1): Point => {
    const [a, b] = farthest(axis);
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const point: Point = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    point[axis] -= length / 2;
    return point;
  };
  return { p1: tip(1), p2: tip(0) };
}

/** 화면에 놓인 마스크 텍스처에서 웨이퍼의 점에 오는 색. 셰이더가 하는 것과 같은 계산이다. */
function texel(x: number, y: number): number[] {
  const view = computeView("roi", meta);
  const [gw, gh] = meta.display_grid;
  const bytes = coverageBytes(mask, gw, gh);
  const { offset, repeat } = roiTransform(view, meta);
  const [u, v] = windowUv(x, y, view);
  // flipY가 꺼진 데이터 텍스처는 0행이 v 0이다.
  const column = Math.floor((offset[0] + u * repeat[0]) * gw);
  const row = Math.floor((offset[1] + v * repeat[1]) * gh);
  const k = 4 * (row * gw + column);
  return Array.from(bytes.subarray(k, k + 3));
}

/** 투과율 하나의 색 */
const colorOf = (value: number) =>
  Array.from(coverageBytes(new Float32Array([value]), 1, 1).subarray(0, 3));

describe("L 형상의 실제 계산 결과로 본 방향", () => {
  it("무늬 평면의 UV와 위치가 windowUv, uvToScene의 규칙이다", () => {
    const view = computeView("roi", meta);
    const side = (2 * view.halfWidth) / UNIT_NM.pattern;
    const plane = new PlaneGeometry(side, side).rotateX(-Math.PI / 2);
    const { position, uv } = plane.attributes;
    for (let i = 0; i < position.count; i++) {
      const want = uvToScene(uv.getX(i), uv.getY(i), view, UNIT_NM.pattern);
      expect(position.getX(i)).toBeCloseTo(want[0], 6);
      expect(position.getY(i)).toBeCloseTo(want[1], 6);
      expect(position.getZ(i)).toBeCloseTo(want[2], 6);
    }
  });

  it("마스크 텍스처에서 두 팔 안은 무늬의 색이고 뒤집은 자리는 바탕의 색이다", () => {
    const target = pairs(contour.target_points);
    const { p1, p2 } = armPoints(target);
    const { cx, cy } = computeView("roi", meta);
    // 밝은 바탕 마스크는 무늬가 막는 쪽(투과 0)이다.
    expect(meta.tone).toBe("bright_field");
    const feature = colorOf(0);
    const ground = colorOf(1);
    expect(feature).not.toEqual(ground);
    for (const p of [p1, p2]) {
      expect(inside(p, target)).toBe(true);
      expect(texel(...p), `무늬 ${p}`).toEqual(feature);
      const flipped: Point[] = [
        [2 * cx - p[0], p[1]],
        [p[0], 2 * cy - p[1]],
      ];
      const outside = flipped.filter((q) => !inside(q, target));
      expect(outside.length).toBeGreaterThan(0);
      for (const q of outside) expect(texel(...q), `바탕 ${q}`).toEqual(ground);
    }
  });

  it("인쇄 컨투어가 타깃 윤곽과 같은 사분면에 놓인다", () => {
    const view = computeView("roi", meta);
    const quadrant = (points: Float32Array, offsets: Uint32Array) => {
      // 컴포넌트가 선을 놓는 함수를 거친다. 장면의 x가 오른쪽, -z가 위다.
      const segments = contourSegments(
        points,
        offsets,
        view,
        UNIT_NM.pattern,
        LAYER.contour,
      );
      const [x, y] = boxCenter(
        Array.from({ length: segments.length / 3 }, (_, i) => [
          segments[3 * i],
          -segments[3 * i + 2],
        ]),
      );
      return [Math.sign(x), Math.sign(y)];
    };
    const [wantX, wantY] = boxCenter(pairs(contour.target_points));
    const want = [Math.sign(wantX - view.cx), Math.sign(wantY - view.cy)];
    // 가운데가 축 위면 이 시험은 아무것도 가르지 못한다.
    expect(want).not.toContain(0);
    expect(quadrant(contour.target_points, contour.target_offsets)).toEqual(
      want,
    );
    expect(quadrant(contour.line_points, contour.line_offsets)).toEqual(want);
  });
});

describe("카메라의 방향", () => {
  const window: WindowNm = { halfWidthNm: 600, halfHeightNm: 600 };
  const [width, height] = [960, 600];

  function project(level: "pattern" | "mask", top: boolean) {
    const pose = stationPose(level, window);
    const { position, target } = poseToLookAt(top ? topPose(pose) : pose);
    const camera = new PerspectiveCamera(FOV_DEG, width / height, 0.1, 1000);
    camera.position.set(...position);
    camera.lookAt(...target);
    camera.updateMatrixWorld();
    return (x: number, y: number) =>
      projectPoint(
        new Vector3(...waferToScene(x, y, 0, UNIT_NM[level])),
        camera,
        width,
        height,
      );
  }

  for (const level of ["pattern", "mask"] as const) {
    for (const top of [true, false]) {
      it(`${level} ${top ? "위에서 보기" : "기본 시점"}: +x가 오른쪽, +y가 위다`, () => {
        const at = project(level, top);
        const center = at(0, 0);
        const right = at(100, 0);
        const up = at(0, 100);
        expect(right.visible && up.visible).toBe(true);
        expect(right.x).toBeGreaterThan(center.x);
        expect(right.y).toBeCloseTo(center.y, 6);
        expect(up.y).toBeLessThan(center.y);
        expect(up.x).toBeCloseTo(center.x, 6);
      });
    }
  }
});

describe("겹친 층의 차례", () => {
  it("지도 < 컨투어 < 타깃이다", () => {
    expect(LAYER.map).toBeLessThan(LAYER.contour);
    expect(LAYER.contour).toBeLessThan(LAYER.target);
  });
});
