// 조명계의 광원 원판에 그릴 윤곽(02.1-UI-SPEC "빛"). 광원의 모양은 코어가 준 부채꼴(`SourceArc`, C-15)
// 그대로이고 여기서는 꺾은선으로 바꾸기만 한다. 좌표는 퓨필 뷰와 같은 방향 사인의 평면(x, y)이다.
// three를 가져오지 않는다.

import type { SourceArc } from "../compute/types";
import { waferToScene } from "./coords";
import type { Point3 } from "./parts";

/** 호를 나누는 각(도) */
export const ARC_STEP_DEG = 5;

type Ring = [number, number][];

export interface SourceOutline {
  outer: Ring;
  hole?: Ring;
}

/** 반지름 `r`의 호 위의 점. 각은 +x에서 반시계다. */
function arcPoints(
  r: number,
  startDeg: number,
  spanDeg: number,
  closed: boolean,
  stepDeg: number,
): Ring {
  const steps = Math.max(1, Math.ceil(Math.abs(spanDeg) / stepDeg));
  // 닫힌 고리는 첫 점을 끝에 되풀이하지 않는다.
  return Array.from({ length: closed ? steps : steps + 1 }, (_, i) => {
    const rad = ((startDeg + (spanDeg * i) / steps) * Math.PI) / 180;
    return [r * Math.cos(rad), r * Math.sin(rad)];
  });
}

/**
 * `scale`은 방향 사인 1당 장면 길이다. 조명계의 원판은 `sourceRadius / na`(σ = 1의 원이 `sourceRadius`),
 * 퓨필 면의 차수는 조리개 고리의 배율이다(orders.ts).
 */
export function sourceOutlines(
  arcs: readonly SourceArc[],
  scale: number,
  stepDeg: number = ARC_STEP_DEG,
): SourceOutline[] {
  return arcs.map(({ r_in, r_out, start_deg, span_deg }) => {
    const inner = r_in * scale;
    const outer = r_out * scale;
    if (span_deg >= 360) {
      return {
        outer: arcPoints(outer, start_deg, 360, true, stepDeg),
        ...(inner > 0 && {
          hole: arcPoints(inner, start_deg, 360, true, stepDeg),
        }),
      };
    }
    const back: Ring =
      inner > 0
        ? arcPoints(inner, start_deg + span_deg, -span_deg, false, stepDeg)
        : [[0, 0]];
    return {
      outer: [
        ...arcPoints(outer, start_deg, span_deg, false, stepDeg),
        ...back,
      ],
    };
  });
}

/** 원판의 평면 좌표를 장면 좌표(원판 중심에서의 차)로. `waferToScene`과 같이 +y가 -z다. */
export function sourceToScene(x: number, y: number): Point3 {
  return waferToScene(x, y, 0, 1);
}
