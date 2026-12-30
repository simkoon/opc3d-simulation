// 인쇄되는 모양이 없을 때의 문장(D-34). 바뀌는 도즈는 코어가 준 값이고, 여기서는 도즈 컨트롤의
// 자릿수에 맞추고 컨트롤의 범위 안인지만 본다. 범위의 숫자는 코어의 ControlSpec에서 온다.

import type { ControlSpec, ResistResult } from "../compute/types";
import { formatField } from "./format";
import { t } from "./t";

/**
 * 범례 줄 자리에 적을 문장. 인쇄되는 모양이 있으면 null이다.
 *
 * 말한 도즈를 넣으면 실제로 바뀌게 방향을 맞춘다. `opensAt`은 그보다 커야 열리므로 그 위의 첫
 * 눈금이고, `remainsAt`은 그 이하면 남으므로 내림이다.
 */
export function contourMessage(
  resist: Pick<ResistResult, "state" | "opensAt" | "remainsAt">,
  dose: ControlSpec,
): string | null {
  if (resist.state === "patterned") return null;
  const digits = dose.digits ?? 2;
  const scale = 10 ** digits;
  const text = (v: number) => formatField(v, digits);
  const range = { min: text(dose.min), max: text(dose.max) };
  // 인쇄되는 도즈는 (opensAt, remainsAt]이다. 그 사이에 눈금이 없으면(해상 한계 아래의 균일한 영상,
  // 확산이 명암을 지운 영상) 도즈를 옮겨도 전면 남음과 전면 제거를 오갈 뿐이라 도즈를 권하지 않는다.
  // 이 상태는 피치가 있는 패턴에서만 생겨서 문장이 피치를 말할 수 있다.
  // opensAt이 무한대면(세기가 양수인 곳이 없다) 아래의 범위 문장이 맡는다.
  if (
    Number.isFinite(resist.opensAt) &&
    Math.floor(resist.opensAt * scale) + 1 >
      Math.floor(resist.remainsAt * scale)
  ) {
    return t("contour.no_contrast");
  }
  if (resist.state === "all_resist") {
    const opens = (Math.floor(resist.opensAt * scale) + 1) / scale;
    return opens <= dose.max
      ? t("contour.all_resist", { d: text(opens) })
      : t("contour.all_resist.out", range);
  }
  // 세기가 0 이하인 곳이 있으면 무한대다. 컨트롤의 최댓값을 넘는 도즈는 말하지 않는다.
  const remains = Math.min(
    Math.floor(resist.remainsAt * scale) / scale,
    dose.max,
  );
  return remains >= dose.min
    ? t("contour.all_removed", { d: text(remains) })
    : t("contour.all_removed.out", range);
}
