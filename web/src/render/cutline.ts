// 컷라인과 표시 영역. 순수 함수만 두고 React와 DOM을 쓰지 않는다.
// 좌표 규약은 view.ts와 같다(C-03).

import type { CutPosition } from "../compute/types";
import type { Cursor } from "./sample";
import { nmToPlot, plotToNm, type View } from "./view";

/** 컷라인이 따라가는 축의 표시 범위(nm). 가로선은 x, 세로선은 y다. */
export function cutRange(
  cut: CutPosition,
  view: View,
): [from: number, to: number] {
  const center = cut.orientation === "horizontal" ? view.cx : view.cy;
  return [center - view.halfWidth, center + view.halfWidth];
}

/** 고정된 좌표가 표시 영역 밖이면 가까운 끝으로 당긴다. */
export function clampCut(cut: CutPosition, view: View): CutPosition {
  const center = cut.orientation === "horizontal" ? view.cy : view.cx;
  const position_nm = Math.max(
    center - view.halfWidth,
    Math.min(center + view.halfWidth, cut.position_nm),
  );
  return { orientation: cut.orientation, position_nm };
}

/**
 * 포인터(플롯 왼쪽 위가 원점인 CSS px)에서 컷라인까지의 거리(px)와, 포인터 자리의 좌표를 1 nm로
 * 맞춘 값. 좌표는 컷라인이 움직이는 축(가로선은 y, 세로선은 x)의 것이다.
 */
export function cutHit(
  cut: CutPosition,
  view: View,
  sizePx: number,
  px: number,
  py: number,
): { distancePx: number; pointerNm: number } {
  const horizontal = cut.orientation === "horizontal";
  const line = nmToPlot(view, sizePx, cut.position_nm, cut.position_nm);
  const at = plotToNm(view, sizePx, px, py);
  return {
    distancePx: Math.abs(horizontal ? py - line.y : px - line.x),
    pointerNm: Math.round(horizontal ? at.y : at.x),
  };
}

/** 읽기 커서를 컷라인 위로 옮긴 점. 컷라인을 따라가는 좌표는 그대로다. */
export function cursorOnCut(cursor: Cursor, cut: CutPosition): Cursor {
  return cut.orientation === "horizontal"
    ? { xNm: cursor.xNm, yNm: cut.position_nm }
    : { xNm: cut.position_nm, yNm: cursor.yNm };
}
