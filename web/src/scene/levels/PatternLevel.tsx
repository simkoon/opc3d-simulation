// 인쇄 패턴 단계(1 = 100 nm)의 바탕: 관심 영역 창 크기의 기판 평면. 창의 중심이 원점이다. 결과가 오기
// 전에는 아무것도 그리지 않는다. 조명 없는 재질이라 토큰의 색 그대로다.

import { computeView } from "../../render/view";
import { useSimStore } from "../../store/simStore";
import { LEVEL_VIEW } from "../controls";
import { waferToScene } from "../coords";
import type { SceneColors } from "../tokens";

export function PatternLevel({ colors }: { colors: SceneColors }) {
  const halfNm = useSimStore((s) =>
    s.meta ? computeView("roi", s.meta).halfWidth : null,
  );
  if (halfNm === null) return null;
  const [x, , z] = waferToScene(halfNm, -halfNm, 0, LEVEL_VIEW.pattern.unitNm);
  return (
    // XY에 만든 평면을 눕힌다(coords.ts). 윗면이 y = 0이다.
    <mesh rotation-x={-Math.PI / 2}>
      <planeGeometry args={[2 * x, 2 * z]} />
      <meshBasicMaterial color={colors["scene-substrate"]} toneMapped={false} />
    </mesh>
  );
}
