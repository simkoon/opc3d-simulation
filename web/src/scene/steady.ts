// 미리보기 동안의 입체. 압출은 폴리곤의 점 수에 비례해 느리고(점 4500개에 약 11 ms, 8100개에 약 23 ms를
// 쟀다), 한 프레임(16 ms)을 넘기면 끌기가 끊긴다. 그런 결과의 미리보기는 그리지 않고 앞의 최종 결과를
// 그대로 둔다. 그때 장면의 점선 테두리와 "미리보기" 칩이 "지금 입력의 최종 결과가 아니다"를 말한다.
// 판단은 점의 수로만 한다. 시간을 재면 기계마다 다른 것을 그린다. three를 가져오지 않는다.

import type { Quality } from "../compute/types";

/** 이보다 점이 많은 결과의 입체는 무겁다. */
export const HEAVY_SOLID_POINTS = 6000;

type Result = {
  resist: { polygonPoints: Float32Array } | null;
} | null;

/** `next`를 그리지 않고 앞서 그린 `held`를 두는가 */
export function keepsSolid(
  next: Result,
  quality: Quality | null,
  held: Result,
): boolean {
  return (
    quality === "preview" &&
    !!held?.resist &&
    !!next?.resist &&
    next.resist.polygonPoints.length / 2 > HEAVY_SOLID_POINTS
  );
}
