// 마스크 무늬 단계(1 = 100 nm)의 바탕: 관심 영역 창 크기의 얇은 판과 테두리. 창의 중심이 원점이다.
// 결과가 오기 전에는 창을 모르므로 아무것도 그리지 않는다. 지어낸 자리 무늬를 두지 않는다.

import { useEffect, useMemo } from "react";
import { BoxGeometry, EdgesGeometry } from "three";
import { computeView } from "../../render/view";
import { useSimStore } from "../../store/simStore";
import { LEVEL_VIEW } from "../controls";
import { waferToScene } from "../coords";
import type { SceneColors } from "../tokens";

/** 판의 두께(장면 단위). 그림에만 쓰는 값이다. */
const THICKNESS = 0.3;

function Plate({ halfNm, colors }: { halfNm: number; colors: SceneColors }) {
  const { plate, edges } = useMemo(() => {
    const [x, , z] = waferToScene(halfNm, -halfNm, 0, LEVEL_VIEW.mask.unitNm);
    const plate = new BoxGeometry(2 * x, THICKNESS, 2 * z);
    return { plate, edges: new EdgesGeometry(plate) };
  }, [halfNm]);
  useEffect(
    () => () => {
      plate.dispose();
      edges.dispose();
    },
    [plate, edges],
  );
  return (
    // 윗면이 y = 0이다.
    <group position={[0, -THICKNESS / 2, 0]}>
      <mesh geometry={plate}>
        <meshStandardMaterial color={colors["scene-body-dim"]} />
      </mesh>
      <lineSegments geometry={edges}>
        <lineBasicMaterial color={colors["scene-edge"]} />
      </lineSegments>
    </group>
  );
}

export function MaskLevel({ colors }: { colors: SceneColors }) {
  const halfNm = useSimStore((s) =>
    s.meta ? computeView("roi", s.meta).halfWidth : null,
  );
  if (halfNm === null) return null;
  return (
    <group>
      <Plate halfNm={halfNm} colors={colors} />
      <directionalLight position={[-20, 40, 30]} intensity={2.5} />
    </group>
  );
}
