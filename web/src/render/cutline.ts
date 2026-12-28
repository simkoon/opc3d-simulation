// 컷라인과 표시 영역. 순수 함수만 두고 React와 DOM을 쓰지 않는다.
// 좌표 규약은 view.ts와 같다(C-03).

import type { CutPosition } from "../compute/types";
import type { View } from "./view";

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
