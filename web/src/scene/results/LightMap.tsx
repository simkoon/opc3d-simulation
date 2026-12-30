// 빛의 세기 지도와 그 위의 인쇄 컨투어, 타깃(D-27, D-28). 색은 2D의 aerial 패널과 같은 LUT와 색 범위이고,
// 선의 점은 코어가 대역 제한 영상에서 뽑은 것 그대로다. 지도를 높이로 세우지 않는다. 무늬 단위
// (1 = 100 nm)이고 창의 중심이 원점이다.

import { useMemo } from "react";
import { computeView } from "../../render/view";
import { OVERLAY_WIDTHS } from "../../ui/PlotInteraction";
import { LAYER, UNIT_NM } from "../coords";
import { contourSegments, patternSize } from "../pattern";
import { aerialBytes } from "../textures";
import { NOT_COMPUTED_OPACITY, type SceneColors } from "../tokens";
import type { SceneResult } from "../useResult";
import { Hairlines, OverlayLines } from "./OverlayLines";
import { useMapMaterial } from "./useMapMaterial";

/** 타깃 점선의 한 칸은 창 한 변의 1/120이다. 창이 500px 안팎이면 4px다. */
const DASHES_PER_SIDE = 120;

export function LightMap({
  result: { meta, aerial, resist },
  colors,
  showTarget = false,
  hairline = false,
  dimmed = false,
}: {
  result: SceneResult;
  colors: SceneColors;
  showTarget?: boolean;
  /**
   * 무늬를 작게 놓는 곳. 컨투어를 후광 없는 1px로 긋는다. 기본(2px 심, 5px 후광)으로는 밀집 선의 반
   * 주기가 몇 px인 곳에서 선이 지도를 다 덮는다.
   */
  hairline?: boolean;
  /** 계산되지 않음. 지도가 흐려진다. 그때 컨투어는 결과에 없다. */
  dimmed?: boolean;
}) {
  const material = useMapMaterial(
    aerial,
    meta,
    aerialBytes,
    dimmed ? NOT_COMPUTED_OPACITY : 1,
  );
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
      {/* 재질은 훅이 버린다. `dispose={null}`을 두면 자식 형상까지 남는다. */}
      <mesh rotation-x={-Math.PI / 2} material={material}>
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
      {contour &&
        contour.length > 0 &&
        (hairline ? (
          <Hairlines segments={contour} color={colors["overlay-before"]} />
        ) : (
          <OverlayLines
            segments={contour}
            color={colors["overlay-before"]}
            haloColor={colors["overlay-halo"]}
            width={OVERLAY_WIDTHS.contour}
            order={3}
          />
        ))}
    </group>
  );
}
