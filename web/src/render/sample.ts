// 표시 격자에서 값을 읽는 순수 함수와 읽기 커서의 이동 규칙. React와 DOM을 쓰지 않는다.
//
// 좌표 규약(C-03, C-04): 배열은 [iy][ix] 행 우선이고 행 0이 가장 아래(-y)다. 원점은 타일 중심이고
// 픽셀 i의 중심은 -L/2 + (i + 1/2)·L/N이다. 모든 좌표는 웨이퍼 기준(1x) nm다.

import type { Meta } from "../compute/types";
import { plotToNm, type View } from "./view";

/** 값 읽기에 필요한 메타 필드 */
export type SampleMeta = Pick<Meta, "tile_nm" | "display_grid" | "anchor_nm">;

/** 읽기 커서: 웨이퍼 기준 nm 좌표 한 점 */
export interface Cursor {
  xNm: number;
  yNm: number;
}

/**
 * 표시 격자의 양선형 보간 값. 표본 위치는 픽셀 중심이라 픽셀 중심에서는 그 픽셀의 값 그대로다.
 * 첫 픽셀 중심보다 바깥쪽(타일 가장자리 반 픽셀)은 가장 가까운 픽셀 값으로 clamp한다.
 * 타일 밖 좌표, 유한하지 않은 좌표, 격자와 길이가 맞지 않는 배열은 null이다.
 */
export function sampleBilinear(
  data: Float32Array,
  meta: Pick<SampleMeta, "tile_nm" | "display_grid">,
  xNm: number,
  yNm: number,
): number | null {
  const [tx, ty] = meta.tile_nm;
  const [gw, gh] = meta.display_grid;
  if (gw < 1 || gh < 1 || data.length !== gw * gh) return null;
  if (!Number.isFinite(xNm) || !Number.isFinite(yNm)) return null;
  if (xNm < -tx / 2 || xNm > tx / 2 || yNm < -ty / 2 || yNm > ty / 2) {
    return null;
  }
  // 픽셀 중심을 정수로 두는 연속 인덱스
  const u = Math.min(Math.max((xNm + tx / 2) / (tx / gw) - 0.5, 0), gw - 1);
  const v = Math.min(Math.max((yNm + ty / 2) / (ty / gh) - 0.5, 0), gh - 1);
  const i0 = Math.min(Math.floor(u), gw - 1);
  const j0 = Math.min(Math.floor(v), gh - 1);
  const i1 = Math.min(i0 + 1, gw - 1);
  const j1 = Math.min(j0 + 1, gh - 1);
  const fx = u - i0;
  const fy = v - j0;
  const lower = data[j0 * gw + i0] * (1 - fx) + data[j0 * gw + i1] * fx;
  const upper = data[j1 * gw + i0] * (1 - fx) + data[j1 * gw + i1] * fx;
  return lower * (1 - fy) + upper * fy;
}

/** 기준점(패턴 중심 강도를 읽는 위치)에 놓은 커서 */
export function anchorCursor(meta: Pick<SampleMeta, "anchor_nm">): Cursor {
  return { xNm: meta.anchor_nm[0], yNm: meta.anchor_nm[1] };
}

/**
 * 커서를 표시 픽셀 `dxCells`, `dyCells`칸 옮긴다(+y가 위쪽). 결과는 표시 영역과 타일이 겹치는
 * 부분 안으로 clamp한다. 커서가 null이면 기준점에서 시작한다.
 */
export function stepCursor(
  cursor: Cursor | null,
  dxCells: number,
  dyCells: number,
  meta: SampleMeta,
  view: View,
): Cursor {
  const [tx, ty] = meta.tile_nm;
  const [gw, gh] = meta.display_grid;
  const from = cursor ?? anchorCursor(meta);
  const clamp = (v: number, lo: number, hi: number) =>
    Math.min(Math.max(v, lo), hi);
  return {
    xNm: clamp(
      from.xNm + dxCells * (tx / gw),
      Math.max(view.cx - view.halfWidth, -tx / 2),
      Math.min(view.cx + view.halfWidth, tx / 2),
    ),
    yNm: clamp(
      from.yNm + dyCells * (ty / gh),
      Math.max(view.cy - view.halfWidth, -ty / 2),
      Math.min(view.cy + view.halfWidth, ty / 2),
    ),
  };
}

/**
 * 플롯 안의 포인터 위치(CSS px, 플롯 왼쪽 위가 원점)를 nm 좌표로 바꾼다. `plotToNm`과 같은 좌표이고
 * 플롯 밖이면 null이다.
 */
export function cursorFromPointer(
  view: View,
  sizePx: number,
  px: number,
  py: number,
): Cursor | null {
  if (!(sizePx > 0) || !Number.isFinite(px) || !Number.isFinite(py)) {
    return null;
  }
  if (px < 0 || px > sizePx || py < 0 || py > sizePx) return null;
  const p = plotToNm(view, sizePx, px, py);
  return { xNm: p.x, yNm: p.y };
}

/** 커서가 표시 영역(정사각형) 안에 있는가. 경계는 안쪽으로 본다. */
export function cursorInView(cursor: Cursor, view: View): boolean {
  return (
    Math.abs(cursor.xNm - view.cx) <= view.halfWidth &&
    Math.abs(cursor.yNm - view.cy) <= view.halfWidth
  );
}
