// 단면의 배치(SCN-04, D-27). 구간은 코어가 컷라인 위에서 준 것이다. 여기서는 자리에 놓기만 한다.
// three를 가져오지 않는다. 좌표는 모두 `waferToScene`으로 만들고, 원점은 웨이퍼 좌표의 원점이다(창의
// 중심으로 옮기는 것은 그리는 쪽이다).

import type { CutPosition } from "../compute/types";
import { waferToScene } from "./coords";

/** 그림에만 쓰는 기판의 예시 깊이(nm). 물리 값이 아니고 계산에 들어가지 않는다. */
export const SUBSTRATE_DEPTH_NM = 60;

type Point = [number, number, number];

/** 컷 평면 위의 사각형. 네 꼭짓점의 장면 좌표를 둘레를 따라 적는다. */
export type Rect3 = [Point, Point, Point, Point];

/**
 * 컷라인의 단면 평면(three의 `Plane` 규약: `normal · p + constant < 0`이 잘린다). 잘리는 쪽은
 * `controls.ts`의 `sectionPose`에서 카메라가 서는 쪽이다. 가로 컷은 y가 작은 앞쪽, 세로 컷은 x가 작은
 * 왼쪽이다.
 */
export function sectionPlane(
  { orientation, position_nm }: CutPosition,
  unitNm: number,
): { normal: Point; constant: number } {
  const at = position_nm / unitNm;
  return orientation === "horizontal"
    ? { normal: [0, 0, -1], constant: -at }
    : { normal: [1, 0, 0], constant: -at };
}

/** 컷 방향의 `from`~`to`와 높이 `bottom`~`top`(nm)의 사각형 */
function rect(
  { orientation, position_nm }: CutPosition,
  [from, to]: readonly [number, number],
  [bottom, top]: readonly [number, number],
  unitNm: number,
): Rect3 {
  const point = (along: number, height: number) =>
    orientation === "horizontal"
      ? waferToScene(along, position_nm, height, unitNm)
      : waferToScene(position_nm, along, height, unitNm);
  return [
    point(from, bottom),
    point(to, bottom),
    point(to, top),
    point(from, top),
  ];
}

/**
 * 잘린 레지스트의 면. `intervals`는 `CutData.intervals` 그대로다: 레지스트가 남는 구간의 `from, to`(nm)
 * 쌍을 이어 붙인 납작한 배열이고, **구간의 수는 길이의 절반**이다. 구간마다 사각형 하나이며 합치거나
 * 나누지 않는다.
 */
export function capRects(
  intervals: Float32Array,
  cut: CutPosition,
  thicknessNm: number,
  unitNm: number,
): Rect3[] {
  return Array.from({ length: intervals.length / 2 }, (_, i) =>
    rect(
      cut,
      [intervals[2 * i], intervals[2 * i + 1]],
      [0, thicknessNm],
      unitNm,
    ),
  );
}

/** 잘린 기판의 면. 창 `[x0, x1, y0, y1]`의 컷 방향 전체다. */
export function substrateCap(
  [x0, x1, y0, y1]: readonly [number, number, number, number],
  cut: CutPosition,
  unitNm: number,
): Rect3 {
  return rect(
    cut,
    cut.orientation === "horizontal" ? [x0, x1] : [y0, y1],
    [-SUBSTRATE_DEPTH_NM, 0],
    unitNm,
  );
}
