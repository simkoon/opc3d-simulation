// 빛의 길에서 NA에 묶인 것: 조리개 고리의 크기와 렌즈 아래 원뿔의 반각(D-28, 02.1-UI-SPEC "빛"). 양식화한
// 그림이다. 각도는 실제 광선의 각이 아니다. 고리의 가장 큰 크기는 코어가 준 NA 컨트롤의 최댓값에서 오고
// 여기에 숫자로 적지 않는다. three를 가져오지 않고 계산에 쓰이지 않는다.

/** NA가 최댓값일 때 그리는 원뿔의 반각(도). 그림에만 쓰는 값이다. */
export const CONE_MAX_DEG = 26;

/**
 * 조리개가 열린 비(0~1). NA에 비례하고 컨트롤의 최댓값에서 1이다. 범위 밖의 값은 범위의 끝으로 당기고,
 * `NaN`이면 `null`이다.
 */
export function apertureRatio(
  na: number,
  spec: { min: number; max: number },
): number | null {
  if (Number.isNaN(na)) return null;
  return Math.max(spec.min, Math.min(spec.max, na)) / spec.max;
}

/** 원뿔의 반각(도). 조리개가 열린 비에 비례한다. */
export function coneHalfAngleDeg(ratio: number): number {
  return CONE_MAX_DEG * Math.min(1, ratio);
}
