// 코어가 돌려준 구조화 오류를 사전 문장으로 옮긴다(D-07, D-19).
// 허용 범위 숫자는 params에서만 온다. 이 파일에는 범위도 비교도 없다.

import type {
  ControlSpec,
  LithoError,
  ParamField,
  SourceShape,
  Unit,
  Violation,
} from "../compute/types";
import { fieldKey } from "./fields";
import { formatDim, formatField } from "./format";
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
    case "sigma_in_not_less_than_sigma_out":
      return "error.sigma_in_not_less_than_sigma_out";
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

// 계산으로 나온 길이(계산 픽셀, 타일)만 소수 2자리까지 보인다. 사용자가 넣은 값과 그 범위는
// 반올림하지 않고 formatDim에 그대로 넘긴다. 반올림하면 범위 안의 숫자를 보이며 범위 밖이라고 말한다.
const computedNm = (v: number): string => formatDim(Number(v.toFixed(2)));

/** 값 뒤에 붙는 단위 글자. 도 기호는 띄어 쓰지 않는다. */
function unitText(unit: Unit | undefined): string {
  if (unit === "none") return "";
  return unit === "degree" ? t("control.unit_deg") : ` ${t("control.unit")}`;
}

/**
 * 위반 하나를 문장으로 옮긴다. 단위와 자릿수는 `specs`에서 찾는다. 광학 컨트롤은 형태에 따라
 * 화면에서 사라지므로, 부르는 쪽이 모든 형태의 광학 컨트롤까지 넣어야 한다.
 *
 * 그래도 목록에 없는 필드는 다른 프리셋의 치수다. 프리셋을 막 바꿔 직전 위반이 남아 있는
 * 동안이므로 치수의 표기(nm, 입력값 그대로)를 쓴다. `shape`는 지금 조명 형태다.
 */
export function violationMessage(
  v: Violation,
  specs: ControlSpec[],
  shape?: SourceShape,
): string {
  const e = v.error;
  const find = (field: ParamField) => specs.find((c) => c.field === field);
  switch (e.code) {
    case "cd_not_less_than_pitch":
      return t("error.cd_not_less_than_pitch", {
        cd_nm: formatDim(e.params.cd_nm),
        pitch_nm: formatDim(e.params.pitch_nm),
      });
    case "out_of_range": {
      const spec = find(e.params.field);
      const digits = spec?.digits ?? null;
      return t("error.out_of_range", {
        field: t(fieldKey(e.params.field, shape)),
        value: formatField(e.params.value, digits),
        min: formatField(e.params.min, digits),
        max: formatField(e.params.max, digits),
        unit: unitText(spec?.unit),
      });
    }
    case "not_finite":
      return t("error.not_finite", {
        field: t(fieldKey(e.params.field, shape)),
      });
    case "sigma_in_not_less_than_sigma_out":
      return t("error.sigma_in_not_less_than_sigma_out", {
        in: formatField(e.params.sigma_in, find("sigma_in")?.digits ?? null),
        out: formatField(e.params.sigma_out, find("sigma_out")?.digits ?? null),
        min: formatDim(e.params.min_difference),
      });
    case "pixel_too_coarse":
      return t("error.pixel_too_coarse", {
        pixel_nm: computedNm(e.params.pixel_nm),
        max_pixel_nm: computedNm(e.params.max_pixel_nm),
      });
    case "isolated_tile_too_small":
      return t("error.isolated_tile_too_small", {
        tile_nm: computedNm(e.params.tile_nm),
        min_tile_nm: computedNm(e.params.min_tile_nm),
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
