// 레지스트의 두 색 평면도: 기판(`scene-substrate`) 위에 남는 영역(`scene-resist`). 폴리곤은 코어가 준
// 것이고 여기서는 삼각 분할만 한다(D-27). 조명 없는 재질이라 토큰의 색 그대로다. 무늬 단위
// (1 = 100 nm)이고 창의 중심이 원점이다. 컨투어가 없으면(결과 전, 계산되지 않음) 아무것도 그리지 않는다.

import { useEffect, useMemo } from "react";
import { PlaneGeometry, ShapeGeometry } from "three";
import { computeView } from "../../render/view";
import { LAYER_STEP, UNIT_NM } from "../coords";
import { patternSize } from "../pattern";
import { polygonsToShapes } from "../shapes";
import { NOT_COMPUTED_OPACITY, type SceneColors } from "../tokens";
import type { SceneResult } from "../useResult";

export function ResistPlan({
  result: { meta, resist },
  colors,
  dimmed = false,
}: {
  result: SceneResult;
  colors: SceneColors;
  /** 계산되지 않음 */
  dimmed?: boolean;
}) {
  const side = patternSize(meta);
  const remains = useMemo(() => {
    if (!resist || resist.state === "all_removed") return null;
    // 전면에 남으면 창 전체다.
    if (resist.state === "all_resist") return new PlaneGeometry(side, side);
    const { cx, cy } = computeView("roi", meta);
    return new ShapeGeometry(
      polygonsToShapes(resist, UNIT_NM.pattern),
    ).translate(-cx / UNIT_NM.pattern, -cy / UNIT_NM.pattern, 0);
  }, [resist, meta, side]);
  useEffect(() => () => remains?.dispose(), [remains]);

  // `transparent`를 바꾸면 재질을 새로 만든다. `key`는 펼치는 객체에 넣지 않고 JSX에 직접 준다.
  const fade = {
    transparent: dimmed,
    opacity: dimmed ? NOT_COMPUTED_OPACITY : 1,
    toneMapped: false,
  };
  if (!resist) return null;
  return (
    <group>
      <mesh rotation-x={-Math.PI / 2}>
        <planeGeometry args={[side, side]} />
        <meshBasicMaterial
          key={String(dimmed)}
          {...fade}
          color={colors["scene-substrate"]}
        />
      </mesh>
      {remains && (
        <mesh
          geometry={remains}
          position-y={LAYER_STEP / UNIT_NM.pattern}
          rotation-x={-Math.PI / 2}
        >
          <meshBasicMaterial
            key={String(dimmed)}
            {...fade}
            color={colors["scene-resist"]}
          />
        </mesh>
      )}
    </group>
  );
}
