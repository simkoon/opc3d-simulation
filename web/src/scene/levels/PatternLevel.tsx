// 인쇄 패턴 단계(1 = 100 nm): 2D의 관심 영역과 같은 창(D-31, D-32). 빛의 세기 표시는 기판 평면 위의 지도와
// 타깃(점선), 인쇄 컨투어(실선)이고, 레지스트 표시는 기판 위의 입체와 두께 치수선이다. 창의 중심이 원점이다.
// 결과가 오기 전에는 아무것도 그리지 않는다. 지도를 높이로 세우지 않는다: 높이 지도는 레지스트 두께로 읽힌다.

import { scaleBarLength } from "../../render/ticks";
import { computeView, type ViewMeta } from "../../render/view";
import { useSimStore } from "../../store/simStore";
import { LEVEL_VIEW } from "../controls";
import { LAYER, waferToScene } from "../coords";
import { type Dimension, DimLine } from "../DimLine";
import type { Anchor } from "../LabelProjector";
import { patternSize } from "../pattern";
import type { ResultState } from "../resultState";
import { LightMap } from "../results/LightMap";
import { Resist, thicknessBar } from "../results/Resist";
import { ResultFrame } from "../results/ResultFrame";
import type { SceneColors } from "../tokens";
import type { SceneResult } from "../useResult";

/** 치수선이 창의 앞쪽 가장자리에서 떨어진 거리와 눈금의 반 길이(창 한 변에 대한 비). 점선 테두리보다 바깥이다. */
const BAR_OFFSET = 0.06;
const BAR_TICK = 0.0125;

/**
 * nm 단계의 바닥 치수선: 창의 앞쪽(-y) 가장자리 바깥의 가운데. 길이는 2D의 스케일 바와 같은 함수다.
 * 마스크 무늬 단계도 같은 것을 쓴다. 라벨은 선의 오른쪽 끝 옆에 선다. 선 위에 두면 짧은 선을 다 덮고,
 * 아래에 두면 위에서 보기에서 장면 밖으로 나간다.
 */
export function floorBar(
  id: "dim-pattern-bar" | "dim-mask-bar",
  meta: ViewMeta,
): { dimension: Dimension; anchor: Anchor; tick: number } {
  const level = id === "dim-mask-bar" ? "mask" : "pattern";
  const { unitNm } = LEVEL_VIEW[level];
  const { halfWidth } = computeView("roi", meta);
  const half = scaleBarLength(2 * halfWidth) / 2;
  const side = (2 * halfWidth) / unitNm;
  const from = waferToScene(-half, -halfWidth, 0, unitNm);
  const to = waferToScene(half, -halfWidth, 0, unitNm);
  const offset: Dimension["offset"] = [0, 0, BAR_OFFSET * side];
  return {
    dimension: { id, from, to, offset },
    anchor: {
      id,
      position: [to[0], to[1], to[2] + offset[2]],
      align: "start",
    },
    tick: BAR_TICK * side,
  };
}

export function PatternLevel({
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
  const show = useSimStore((s) => s.view.show);
  if (halfNm === null) return null;
  const { unitNm } = LEVEL_VIEW.pattern;
  const side = (2 * halfNm) / unitNm;
  const dimmed = state === "not-computed";
  // 계산되지 않음에서는 컨투어가 없다(2D와 같다). 창이 비지 않게 흐린 빛의 지도를 둔다.
  const light = show === "light" || (dimmed && !result?.resist);
  const bar = result && floorBar("dim-pattern-bar", result.meta);
  const thickness =
    !light && result?.resist && result.resist.state !== "all_removed"
      ? thicknessBar(result.meta, null)
      : null;
  return (
    <group>
      {/* XY에 만든 평면을 눕힌다(coords.ts). 결과 면(y = 0)과 겹치지 않게 조금 아래다. 레지스트 표시는
          기판이 두께를 가진 입체라 `Resist`가 그린다. */}
      {light && (
        <mesh rotation-x={-Math.PI / 2} position-y={-LAYER.target / unitNm}>
          <planeGeometry args={[side, side]} />
          <meshBasicMaterial
            color={colors["scene-substrate"]}
            toneMapped={false}
          />
        </mesh>
      )}
      {result &&
        (light ? (
          <LightMap
            result={result}
            colors={colors}
            showTarget
            dimmed={dimmed}
          />
        ) : (
          <Resist result={result} colors={colors} dimmed={dimmed} />
        ))}
      {result && (
        <ResultFrame
          side={patternSize(result.meta)}
          shown={state === "preview" || state === "computing"}
          colors={colors}
        />
      )}
      {bar && (
        <DimLine
          dimension={bar.dimension}
          tick={bar.tick}
          color={colors["scene-edge"]}
        />
      )}
      {thickness && (
        <DimLine
          dimension={thickness.dimension}
          tick={thickness.tick}
          color={colors["scene-edge"]}
        />
      )}
    </group>
  );
}
