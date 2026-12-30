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
