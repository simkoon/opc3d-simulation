// 마스크 무늬 단계(1 = 100 nm): 관심 영역 창 크기의 얇은 판 위에 계산한 마스크 래스터를 놓는다. 좌표는
// 2D와 같은 웨이퍼 nm이고, 치수선의 값만 레티클 위의 nm(배율 배)다. 상을 뒤집어 그리지 않는다. 창의
// 중심이 원점이다. 결과가 오기 전에는 창을 모르므로 아무것도 그리지 않는다. 지어낸 자리 무늬를 두지
// 않는다.

import { useEffect, useMemo } from "react";
import { BoxGeometry, EdgesGeometry } from "three";
import { computeView } from "../../render/view";
import { useSimStore } from "../../store/simStore";
import { LEVEL_VIEW } from "../controls";
import { LAYER_STEP, waferToScene } from "../coords";
import { DimLine } from "../DimLine";
import { patternSize } from "../pattern";
import type { ResultState } from "../resultState";
import { MaskMap } from "../results/MaskMap";
import { ResultFrame } from "../results/ResultFrame";
import type { SceneColors } from "../tokens";
import type { SceneResult } from "../useResult";
import { floorBar } from "./PatternLevel";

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
    // 윗면이 마스크 무늬(y = 0)와 겹치지 않게 조금 아래다.
    <group
      position={[0, -THICKNESS / 2 - LAYER_STEP / LEVEL_VIEW.mask.unitNm, 0]}
    >
      <mesh geometry={plate}>
        <meshStandardMaterial color={colors["scene-body-dim"]} />
      </mesh>
      <lineSegments geometry={edges}>
        <lineBasicMaterial color={colors["scene-edge"]} />
      </lineSegments>
    </group>
  );
}

export function MaskLevel({
  colors,
  result,
  state,
}: {
  colors: SceneColors;
  result: SceneResult | null;
  state: ResultState;
}) {
  const halfNm = useSimStore((s) =>
    s.meta ? computeView("roi", s.meta).halfWidth : null,
  );
  if (halfNm === null) return null;
  const bar = result && floorBar("dim-mask-bar", result.meta);
  return (
    <group>
      <Plate halfNm={halfNm} colors={colors} />
      {result && (
        <>
          <MaskMap
            result={result}
            colors={colors}
            dimmed={state === "not-computed"}
          />
          <ResultFrame
            side={patternSize(result.meta)}
            shown={state === "preview" || state === "computing"}
            colors={colors}
          />
        </>
      )}
      {bar && (
        <DimLine
          dimension={bar.dimension}
          tick={bar.tick}
          color={colors["scene-edge"]}
        />
      )}
      <directionalLight position={[-20, 40, 30]} intensity={2.5} />
    </group>
  );
}
