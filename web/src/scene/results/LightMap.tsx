// 빛의 세기 지도와 그 위의 인쇄 컨투어, 타깃(D-27, D-28). 색은 2D의 aerial 패널과 같은 LUT와 색 범위이고,
// 선의 점은 코어가 대역 제한 영상에서 뽑은 것 그대로다. 지도를 높이로 세우지 않는다. 무늬 단위
// (1 = 100 nm)이고 창의 중심이 원점이다.

import { useMemo } from "react";
import { computeView } from "../../render/view";
import { OVERLAY_WIDTHS } from "../../ui/PlotInteraction";
import { LAYER, UNIT_NM } from "../coords";
import { contourSegments, patternSize } from "../pattern";
import { aerialBytes } from "../textures";
import type { SceneColors } from "../tokens";
import type { SceneResult } from "../useResult";
import { OverlayLines } from "./OverlayLines";
import { useMapMaterial } from "./useMapMaterial";

/** 타깃 점선의 한 칸은 창 한 변의 1/120이다. 창이 500px 안팎이면 4px다. */
const DASHES_PER_SIDE = 120;

export function LightMap({
  result: { meta, aerial, resist },
  colors,
  showTarget = false,
  contourWidth = OVERLAY_WIDTHS.contour,
}: {
  result: SceneResult;
  colors: SceneColors;
  showTarget?: boolean;
  /** 컨투어의 심과 후광의 굵기(px). 기본은 2D와 같다. */
  contourWidth?: { core: number; halo: number };
}) {
  const material = useMapMaterial(aerial, meta, aerialBytes);
  const side = patternSize(meta);

  const contour = useMemo(
    () =>
      resist?.state === "patterned"
        ? contourSegments(
            resist.linePoints,
            resist.lineOffsets,
            computeView("roi", meta),
            UNIT_NM.pattern,
            LAYER.contour,
          )
        : null,
    [resist, meta],
  );
  const target = useMemo(
    () =>
      showTarget && resist
        ? contourSegments(
            resist.targetPoints,
            resist.targetOffsets,
            computeView("roi", meta),
            UNIT_NM.pattern,
            LAYER.target,
          )
        : null,
    [showTarget, resist, meta],
  );
  const dash = side / DASHES_PER_SIDE;

  return (
    <group>
      <mesh rotation-x={-Math.PI / 2} material={material} dispose={null}>
        <planeGeometry args={[side, side]} />
      </mesh>
      {target && target.length > 0 && (
        <OverlayLines
          segments={target}
          color={colors["overlay-line"]}
          haloColor={colors["overlay-halo"]}
          width={OVERLAY_WIDTHS.target}
          dash={{ size: dash, gap: dash }}
          order={1}
        />
      )}
      {contour && contour.length > 0 && (
        <OverlayLines
          segments={contour}
          color={colors["overlay-before"]}
          haloColor={colors["overlay-halo"]}
          width={contourWidth}
          order={3}
        />
      )}
    </group>
  );
}
