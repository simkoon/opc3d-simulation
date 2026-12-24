// 표시 영역 계산과 nm <-> 플롯 좌표 변환. 순수 함수만 두고 React와 DOM을 쓰지 않는다.
//
// 좌표 규약(docs/CONVENTIONS.md의 C-03): 원점은 계산 타일의 중심이고 +x는 오른쪽, +y는 위쪽이다.
// 모든 좌표는 웨이퍼 기준(1x) nm다. 계산 배열은 행 0이 -y이고, 화면은 위가 +y이므로
// 소스 사각형(`viewToSourceRect`)의 y는 화면 위쪽에서부터 센다(오프스크린 canvas가 이미 행을 뒤집어 둔다).

import type { Meta } from "../compute/types";

export type ViewMode = "roi" | "full";

/** 표시 영역: 한 변이 `2 * halfWidth`인 정사각형(웨이퍼 nm). 두 패널이 하나를 공유한다. */
export interface View {
  cx: number;
  cy: number;
  halfWidth: number;
}

/** 표시 영역 계산에 필요한 메타 필드 */
export type ViewMeta = Pick<
  Meta,
  "tile_nm" | "display_grid" | "anchor_nm" | "boundary" | "dims"
>;

/** 관심 영역의 최소 반폭(nm). 화면 표시용 값이라 코어의 값이 아니다. */
export const ROI_MIN_HALF_WIDTH_NM = 600;
/** 주기 프리셋의 관심 영역은 이 수만큼의 피치를 반폭으로 잡는다(밀집 패턴이 보이게). */
const ROI_PITCHES_PER_HALF_WIDTH = 3;

/**
 * 표시 영역. 관심 영역은 기준점 주변이고 타일 밖으로 나가면 안쪽으로 민다.
 * 전체 보기는 타일 전체(긴 변 기준)를 타일 중심에서 본다.
 */
export function computeView(mode: ViewMode, meta: ViewMeta): View {
  const [tx, ty] = meta.tile_nm;
  if (mode === "full") {
    return { cx: 0, cy: 0, halfWidth: Math.max(tx, ty) / 2 };
  }
  const tileHalf = Math.min(tx, ty) / 2;
  const wanted =
    meta.boundary === "periodic"
      ? Math.max(
          ROI_MIN_HALF_WIDTH_NM,
          ROI_PITCHES_PER_HALF_WIDTH * (meta.dims.pitch_nm ?? 0),
        )
      : ROI_MIN_HALF_WIDTH_NM;
  const halfWidth = Math.min(tileHalf, wanted);
  const clamp = (v: number, tile: number) => {
    const room = tile / 2 - halfWidth;
    return Math.max(-room, Math.min(room, v));
  };
  return {
    cx: clamp(meta.anchor_nm[0], tx),
    cy: clamp(meta.anchor_nm[1], ty),
    halfWidth,
  };
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 표시 영역과 타일이 겹치는 부분(웨이퍼 nm, x 오른쪽, y 위쪽) */
function visibleTileNm(view: View, meta: ViewMeta) {
  const [tx, ty] = meta.tile_nm;
  return {
    xMin: Math.max(view.cx - view.halfWidth, -tx / 2),
    xMax: Math.min(view.cx + view.halfWidth, tx / 2),
    yMin: Math.max(view.cy - view.halfWidth, -ty / 2),
    yMax: Math.min(view.cy + view.halfWidth, ty / 2),
  };
}

/**
 * 표시 격자에서 그릴 부분(표시 픽셀 단위, 소수 허용). 오프스크린 canvas와 같은 방향이라 `sy`는
 * 위쪽(+y)에서부터 센다. 표시 영역이 타일보다 크면(정사각이 아닌 타일의 전체 보기) 타일과 겹치는 부분만이다.
 */
export function viewToSourceRect(
  view: View,
  meta: ViewMeta,
): { sx: number; sy: number; sw: number; sh: number } {
  const [tx, ty] = meta.tile_nm;
  const [gw, gh] = meta.display_grid;
  const dx = tx / gw;
  const dy = ty / gh;
  const v = visibleTileNm(view, meta);
  return {
    sx: (v.xMin + tx / 2) / dx,
    sy: (ty / 2 - v.yMax) / dy,
    sw: (v.xMax - v.xMin) / dx,
    sh: (v.yMax - v.yMin) / dy,
  };
}

/** 웨이퍼 nm -> 플롯 좌표. 플롯은 한 변이 `sizePx`인 정사각형이고 위쪽이 +y다. */
export function nmToPlot(
  view: View,
  sizePx: number,
  xNm: number,
  yNm: number,
): { x: number; y: number } {
  const span = 2 * view.halfWidth;
  return {
    x: ((xNm - (view.cx - view.halfWidth)) / span) * sizePx,
    y: ((view.cy + view.halfWidth - yNm) / span) * sizePx,
  };
}

/** 플롯 좌표 -> 웨이퍼 nm. `nmToPlot`의 역함수다. */
export function plotToNm(
  view: View,
  sizePx: number,
  px: number,
  py: number,
): { x: number; y: number } {
  const span = 2 * view.halfWidth;
  return {
    x: view.cx - view.halfWidth + (px / sizePx) * span,
    y: view.cy + view.halfWidth - (py / sizePx) * span,
  };
}

/** 타일 전체의 사각형(플롯 좌표). 표시 영역 밖으로 나가는 부분도 그대로 돌려준다. */
export function tileRectInPlot(
  view: View,
  sizePx: number,
  meta: ViewMeta,
): Rect {
  const [tx, ty] = meta.tile_nm;
  const topLeft = nmToPlot(view, sizePx, -tx / 2, ty / 2);
  const bottomRight = nmToPlot(view, sizePx, tx / 2, -ty / 2);
  return {
    x: topLeft.x,
    y: topLeft.y,
    w: bottomRight.x - topLeft.x,
    h: bottomRight.y - topLeft.y,
  };
}

/** `viewToSourceRect`가 고른 부분이 플롯에서 차지하는 사각형(플롯 좌표) */
export function visibleRectInPlot(
  view: View,
  sizePx: number,
  meta: ViewMeta,
): Rect {
  const v = visibleTileNm(view, meta);
  const topLeft = nmToPlot(view, sizePx, v.xMin, v.yMax);
  const bottomRight = nmToPlot(view, sizePx, v.xMax, v.yMin);
  return {
    x: topLeft.x,
    y: topLeft.y,
    w: bottomRight.x - topLeft.x,
    h: bottomRight.y - topLeft.y,
  };
}
