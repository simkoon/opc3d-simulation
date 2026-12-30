// 웨이퍼 좌표를 장면 좌표로 옮기는 규칙은 여기 하나다(SCN-02).
//
// 평면과 Shape는 XY에 만들고(x → x, y → y) 메시를 x축으로 -90도 돌린다. 돌린 결과가
// `waferToScene`의 식이다. 2D 화면의 위쪽(+y)이 3D의 뒤쪽(-z)이 되고, 높이는 +y다.
// 그래서 위에서 내려다본 3D는 2D와 같은 그림이고 거울이 아니다.

/** 웨이퍼 (x, y)와 그 위의 높이 h(모두 nm)를 장면 좌표로. 장면 단위 1은 `unitNm`이다. */
export function waferToScene(
  xNm: number,
  yNm: number,
  hNm: number,
  unitNm: number,
): [number, number, number] {
  return [xNm / unitNm, hNm / unitNm, -yNm / unitNm];
}

/** 정사각 창: 중심과 반폭(웨이퍼 nm). `render/view.ts`의 `View`와 같은 모양이다. */
export interface SquareWindow {
  cx: number;
  cy: number;
  halfWidth: number;
}

/**
 * 웨이퍼의 점을 창의 텍스처 좌표로. (-x, -y) 끝이 (0, 0)이고 (+x, +y) 끝이 (1, 1)이다. 창을 덮는
 * 평면(`PlaneGeometry`)의 UV와 그 위 텍스처의 `offset`·`repeat`가 따르는 규칙이다. v 0이 -y라 코어의
 * 행 순서(C-03)와 같다.
 */
export function windowUv(
  xNm: number,
  yNm: number,
  { cx, cy, halfWidth }: SquareWindow,
): [number, number] {
  const side = 2 * halfWidth;
  return [(xNm - cx) / side + 0.5, (yNm - cy) / side + 0.5];
}

/**
 * 텍스처 좌표가 놓이는 장면의 점. 창의 중심이 원점이고 높이는 0이다. XY에 만든 평면을 x축으로 -90도
 * 돌린 것과 같다(`waferToScene`).
 */
export function uvToScene(
  u: number,
  v: number,
  { halfWidth }: SquareWindow,
  unitNm: number,
): [number, number, number] {
  const side = 2 * halfWidth;
  return waferToScene((u - 0.5) * side, (v - 0.5) * side, 0, unitNm);
}

/**
 * 결과 면 위에 겹치는 층의 높이(nm). 위에 있는 것이 아래를 가린다. 타깃이 컨투어 위라 같은 자리여도
 * 가는 타깃의 점선 칸 옆과 틈으로 컨투어가 보인다(D-42 L9).
 */
export const LAYER = { map: 0, contour: 1, target: 2 } as const;

const LEVELS = Object.values(LAYER).sort((a, b) => a - b);
/** 층 사이의 가장 작은 차(nm). 판을 지도 아래로 내리거나 면을 바로 위로 올리는 거리다. */
export const LAYER_STEP = Math.min(
  ...LEVELS.slice(1).map((level, i) => level - LEVELS[i]),
);
/** 가장 높은 층(nm) */
export const LAYER_TOP = Math.max(...LEVELS);

/**
 * 3D 지도와 레지스트 위의 선 굵기(화면 px)와 그리는 차례(후광이 그 수, 심이 그 다음). 컨투어는 2D와 같고
 * 타깃은 가늘게 그 뒤에 그린다. 2D의 `OVERLAY_WIDTHS`는 바꾸지 않는다.
 */
export const OVERLAY_3D = {
  contour: { core: 2, halo: 5 },
  target: { core: 1, halo: 3 },
  order: { contour: 1, target: 3 },
} as const;

/** 축척마다 장면 단위 1에 해당하는 길이(nm). 마스크 좌표는 4배다. */
export const UNIT_NM = { pattern: 100, mask: 100 } as const;

/** 창(가로 `windowW`, 세로 `windowH`)을 비를 지켜 한 변 `side`의 정사각 안에 맞춘다. */
export function fitRect(
  windowW: number,
  windowH: number,
  side: number,
): { width: number; height: number; scale: number } {
  const long = Math.max(windowW, windowH);
  // 비를 먼저 구해 긴 변이 반올림 없이 `side`가 되게 한다.
  return {
    width: side * (windowW / long),
    height: side * (windowH / long),
    scale: side / long,
  };
}
