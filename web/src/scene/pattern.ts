// 결과 무늬의 자리(SCN-02). 무늬 컴포넌트는 "무늬 단위"(1 = 100 nm)로, 관심 영역 창의 중심을 원점에
// 두고 그린다. 좌표는 waferToScene 하나를 거친다. 계산하지 않는다: 점과 창을 옮기고 견주기만 한다.

import { computeView, type View, type ViewMeta } from "../render/view";
import { UNIT_NM, waferToScene } from "./coords";

/** 관심 영역 한 변(무늬 단위) */
export function patternSize(meta: ViewMeta): number {
  return (2 * computeView("roi", meta).halfWidth) / UNIT_NM.pattern;
}

/**
 * 컨투어를 읽은 창이 `view`인가. 2D의 타일 전체 창으로 읽은 컨투어는 3D의 지도 밖으로 나가므로
 * 다시 읽은 것이 올 때까지 놓지 않는다.
 */
export function matchesWindow(
  [left, right, bottom, top]: readonly number[],
  { cx, cy, halfWidth }: View,
): boolean {
  const near = (a: number, b: number) => Math.abs(a - b) < 0.5;
  return (
    near(left, cx - halfWidth) &&
    near(right, cx + halfWidth) &&
    near(bottom, cy - halfWidth) &&
    near(top, cy + halfWidth)
  );
}

/**
 * 꺾은선들을 선분의 쌍(점마다 xyz)으로. `points`는 `[x, y, …]`(웨이퍼 nm), `offsets`는 선마다 시작 점
 * 번호이고 끝에 전체 점 수가 온다. 닫힌 선은 코어가 첫 점을 끝에 되풀이해 준다.
 */
export function contourSegments(
  points: Float32Array,
  offsets: Uint32Array,
  { cx, cy }: Pick<View, "cx" | "cy">,
  unitNm: number,
  hNm: number,
): Float32Array {
  // 점 배열 밖을 가리키는 오프셋은 읽지 않는다(T-02.1-14).
  const count = Math.floor(points.length / 2);
  const out: number[] = [];
  const push = (i: number) =>
    out.push(
      ...waferToScene(points[2 * i] - cx, points[2 * i + 1] - cy, hNm, unitNm),
    );
  for (let line = 0; line + 1 < offsets.length; line++) {
    const end = Math.min(offsets[line + 1], count);
    for (let i = offsets[line]; i + 1 < end; i++) {
      push(i);
      push(i + 1);
    }
  }
  return new Float32Array(out);
}
