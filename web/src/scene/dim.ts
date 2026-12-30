// 계산되지 않음의 흐림(02.1-UI-SPEC "상태")을 명령으로 만든 재질에 준다. 결과에 묶인 재질에만 쓰고
// 파라미터에 묶인 것(조리개, 원뿔)에는 쓰지 않는다.

import type { Material } from "three";
import { NOT_COMPUTED_OPACITY } from "./tokens";

/** 흐리지 않을 때의 값은 재질이 원래 가진 것(`transparent`, `opacity`)을 넘긴다. */
export function dimMaterial(
  material: Material,
  dimmed: boolean,
  { transparent = false, opacity = 1 } = {},
): void {
  const next = transparent || dimmed;
  // `transparent`가 바뀌면 셰이더를 다시 골라야 한다.
  if (material.transparent !== next) material.needsUpdate = true;
  material.transparent = next;
  material.opacity = dimmed ? opacity * NOT_COMPUTED_OPACITY : opacity;
}
