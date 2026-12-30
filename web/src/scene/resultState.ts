// 장면에 그려진 결과가 지금 입력의 것인가(02.1-UI-SPEC "상태"). three를 가져오지 않는다.

import type { Quality } from "../compute/types";
import type { Show } from "../state/viewState";
import type { SimStatus } from "../store/simStore";

export type ResultState =
  "none" | "final" | "preview" | "computing" | "not-computed";

export function resultState({
  status,
  resultQuality,
  showComputing,
}: {
  status: SimStatus;
  resultQuality: Quality | null;
  showComputing: boolean;
}): ResultState {
  switch (status) {
    case "not-computed":
      return "not-computed";
    case "ready":
      return resultQuality ?? "none";
    case "recomputing":
      return showComputing ? "computing" : (resultQuality ?? "none");
    // 첫 결과 전이거나 멈춘 엔진이다.
    case "engine-loading":
    case "computing-first":
    case "engine-failed":
    case "engine-crashed":
      return "none";
  }
}

/**
 * 인쇄 패턴 단계가 빛의 세기 지도를 보이는가. 계산되지 않음에서 남은 레지스트가 없으면 창이 비지 않게 흐린
 * 지도를 둔다. 단면은 지도가 아닐 때만 있다. 치수선을 긋는 쪽과 라벨의 자리를 정하는 쪽이 함께 쓴다.
 */
export function showsLightMap(
  show: Show,
  state: ResultState,
  hasResist: boolean,
): boolean {
  return show === "light" || (state === "not-computed" && !hasResist);
}
