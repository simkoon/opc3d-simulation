// 코어가 돌려준 구조화 오류를 사전 문장으로 옮긴다(D-07, D-19).
// 허용 범위 숫자는 params에서만 온다. 이 파일에는 범위도 비교도 없다.

import type { LithoError, Violation } from "../compute/types";
import { fieldKey } from "./fields";
import { formatDim } from "./format";
import { type Key, t } from "./t";

type Code = LithoError["code"];

/** 오류 코드의 사전 키. 코어에 코드가 늘면 default 가지의 never 단언이 컴파일을 깨뜨린다. */
export function errorKey(code: Code): Key {
  switch (code) {
    case "cd_not_less_than_pitch":
      return "error.cd_not_less_than_pitch";
    case "out_of_range":
      return "error.out_of_range";
    case "not_finite":
      return "error.not_finite";
    case "pixel_too_coarse":
      return "error.pixel_too_coarse";
    case "isolated_tile_too_small":
      return "error.isolated_tile_too_small";
    case "grid_too_large":
      return "error.grid_too_large";
    case "overlapping_features":
      return "error.overlapping_features";
    default: {
      // 새 코드가 유니온에 들어오면 여기서 타입 오류가 난다. 실행 중 낯선 코드는 error.unknown이다.
      const unreachable: never = code;
      void unreachable;
      return "error.unknown";
    }
  }
}

// 계산 픽셀 같은 실수는 소수 2자리까지만 보인다. 부호 규약은 formatDim이 맡는다.
const nm = (v: number): string => formatDim(Number(v.toFixed(2)));

/** 위반 하나를 문장으로 옮긴다. */
export function violationMessage(v: Violation): string {
  const e = v.error;
  switch (e.code) {
    case "cd_not_less_than_pitch":
      return t("error.cd_not_less_than_pitch", {
        cd_nm: nm(e.params.cd_nm),
        pitch_nm: nm(e.params.pitch_nm),
      });
    case "out_of_range":
      return t("error.out_of_range", {
        field: t(fieldKey(e.params.field)),
        value: nm(e.params.value),
        min: nm(e.params.min),
        max: nm(e.params.max),
      });
    case "not_finite":
      return t("error.not_finite", { field: t(fieldKey(e.params.field)) });
    case "pixel_too_coarse":
      return t("error.pixel_too_coarse", {
        pixel_nm: nm(e.params.pixel_nm),
        max_pixel_nm: nm(e.params.max_pixel_nm),
      });
    case "isolated_tile_too_small":
      return t("error.isolated_tile_too_small", {
        tile_nm: nm(e.params.tile_nm),
        min_tile_nm: nm(e.params.min_tile_nm),
      });
    case "grid_too_large":
      return t("error.grid_too_large", {
        n: String(e.params.n),
        max_n: String(e.params.max_n),
      });
    case "overlapping_features":
      return t("error.overlapping_features");
    default: {
      const unknown: { code?: unknown } = e;
      return t("error.unknown", { code: String(unknown.code) });
    }
  }
}
