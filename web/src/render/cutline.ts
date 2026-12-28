// 컷라인과 표시 영역. 순수 함수만 두고 React와 DOM을 쓰지 않는다.
// 좌표 규약은 view.ts와 같다(C-03).

import type { CutPosition } from "../compute/types";
import type { Cursor } from "./sample";
import { nmToPlot, type View } from "./view";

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

/** 포인터(플롯 왼쪽 위가 원점인 CSS px)에서 컷라인까지의 거리(px) */
export function cutDistancePx(
  cut: CutPosition,
  view: View,
  sizePx: number,
  px: number,
  py: number,
): number {
  const line = nmToPlot(view, sizePx, cut.position_nm, cut.position_nm);
  return Math.abs(cut.orientation === "horizontal" ? py - line.y : px - line.x);
}

/**
 * 잡은 자리에서 포인터가 (dxPx, dyPx)만큼 움직였을 때의 컷라인 위치(1 nm 단위). 잡는 순간에는
 * 움직이지 않는다. 가로선은 화면의 위가 +y이고 세로선은 오른쪽이 +x다.
 */
export function draggedPosition(
  start: CutPosition,
  view: View,
  sizePx: number,
  dxPx: number,
  dyPx: number,
): number {
  const movedPx = start.orientation === "horizontal" ? -dyPx : dxPx;
  return Math.round(
    start.position_nm + (movedPx * 2 * view.halfWidth) / sizePx,
  );
}

/** 읽기 커서를 컷라인 위로 옮긴 점. 컷라인을 따라가는 좌표는 그대로다. */
export function cursorOnCut(cursor: Cursor, cut: CutPosition): Cursor {
  return cut.orientation === "horizontal"
    ? { xNm: cursor.xNm, yNm: cut.position_nm }
    : { xNm: cut.position_nm, yNm: cursor.yNm };
}

/**
 * 표본이 `limit`를 넘는 구간들. 양 끝은 표본 번호(실수)다. 넘는 자리는 이웃한 두 표본을 직선으로
 * 이어 구해 그래프의 꺾은선이 그 높이를 지나는 곳과 같다.
 */
export function overSpans(
  values: ArrayLike<number>,
  limit: number,
): [from: number, to: number][] {
  const spans: [number, number][] = [];
  /** 표본 i-1과 i 사이에서 limit를 지나는 자리 */
  const crossing = (i: number) =>
    i - 1 + (limit - values[i - 1]) / (values[i] - values[i - 1]);
  let from: number | null = null;
  for (let i = 0; i < values.length; i++) {
    const over = values[i] > limit;
    if (over && from === null) from = i === 0 ? 0 : crossing(i);
    else if (!over && from !== null) {
      spans.push([from, crossing(i)]);
      from = null;
    }
  }
  if (from !== null) spans.push([from, values.length - 1]);
  return spans;
}
