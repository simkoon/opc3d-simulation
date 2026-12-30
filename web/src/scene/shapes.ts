// 코어의 폴리곤(바깥 고리와 구멍)을 three의 Shape로 옮긴다(D-27). 계산하지 않는다. 점을 버리거나
// 단순화하지 않고, 삼각 분할은 three가 한다.

import { ExtrudeGeometry, Path, Shape, Vector2 } from "three";
import type { ResistResult } from "../compute/types";
import { waferToScene } from "./coords";

type Polygons = Pick<
  ResistResult,
  "polygonPoints" | "ringOffsets" | "polygonRings"
>;

/** 고리 `ring`의 점을 `unitNm`으로 나눈 XY 점. 감는 방향은 three가 맞추므로 그대로 둔다. */
function ringPoints(
  { polygonPoints, ringOffsets }: Polygons,
  ring: number,
  unitNm: number,
): Vector2[] {
  const points: Vector2[] = [];
  for (let i = ringOffsets[ring]; i < ringOffsets[ring + 1]; i++) {
    points.push(
      new Vector2(
        polygonPoints[2 * i] / unitNm,
        polygonPoints[2 * i + 1] / unitNm,
      ),
    );
  }
  return points;
}

/**
 * 폴리곤마다 `Shape` 하나. 첫 고리가 바깥이고 나머지가 `holes`다. XY 평면에 만들고 x축 -90도
 * 회전은 메시가 한다(`coords.ts`).
 */
export function polygonsToShapes(resist: Polygons, unitNm: number): Shape[] {
  const { polygonRings } = resist;
  const shapes: Shape[] = [];
  for (let p = 0; p + 1 < polygonRings.length; p++) {
    const shape = new Shape(ringPoints(resist, polygonRings[p], unitNm));
    for (let ring = polygonRings[p] + 1; ring < polygonRings[p + 1]; ring++) {
      shape.holes.push(new Path(ringPoints(resist, ring, unitNm)));
    }
    shapes.push(shape);
  }
  return shapes;
}

/**
 * 레지스트가 남는 영역을 두께만큼 수직으로 밀어 올린 형상(D-27, D-36). 모서리를 둥글리지 않고 경사를
 * 주지 않는다. 압출 방향이 장면의 +y가 되게 눕히므로 바닥이 y = 0이고 웨이퍼의 +y가 장면의 -z다
 * (`coords.ts`). 재질 그룹 0이 윗면·아랫면, 1이 옆면이다. 폴리곤이 없으면 null이다. 버리는 것은
 * 부르는 쪽의 일이다.
 */
export function extrudeResist(
  resist: Polygons,
  thicknessNm: number,
  unitNm: number,
): ExtrudeGeometry | null {
  const shapes = polygonsToShapes(resist, unitNm);
  if (shapes.length === 0) return null;
  return new ExtrudeGeometry(shapes, {
    depth: thicknessNm / unitNm,
    bevelEnabled: false,
  }).rotateX(-Math.PI / 2);
}

/**
 * 전면에 남을 때의 평평한 판: 창 `[x0, x1, y0, y1]`(nm) 전체를 덮고 두께만큼이다. 크기와 중심은 장면
 * 좌표다.
 */
export function slabRect(
  [x0, x1, y0, y1]: readonly [number, number, number, number],
  thicknessNm: number,
  unitNm: number,
): { size: [number, number, number]; center: [number, number, number] } {
  return {
    size: [(x1 - x0) / unitNm, thicknessNm / unitNm, (y1 - y0) / unitNm],
    center: waferToScene((x0 + x1) / 2, (y0 + y1) / 2, thicknessNm / 2, unitNm),
  };
}

/** 고리의 넓이(nm^2). 신발끈 식이고 감는 방향과 무관하다. */
function ringArea(
  { polygonPoints, ringOffsets }: Polygons,
  ring: number,
): number {
  const start = ringOffsets[ring];
  const end = ringOffsets[ring + 1];
  let twice = 0;
  for (let i = start, j = end - 1; i < end; j = i++) {
    twice +=
      polygonPoints[2 * j] * polygonPoints[2 * i + 1] -
      polygonPoints[2 * i] * polygonPoints[2 * j + 1];
  }
  return Math.abs(twice) / 2;
}

/** 폴리곤 `polygon`의 넓이(nm^2): 바깥 고리에서 구멍을 뺀다. */
export function polygonArea(resist: Polygons, polygon: number): number {
  const first = resist.polygonRings[polygon];
  let area = ringArea(resist, first);
  for (let ring = first + 1; ring < resist.polygonRings[polygon + 1]; ring++) {
    area -= ringArea(resist, ring);
  }
  return area;
}
