// 장면에 그려진 결과가 지금 입력의 것인가(02.1-UI-SPEC "상태"). three를 가져오지 않는다.

import type { Quality } from "../compute/types";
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
