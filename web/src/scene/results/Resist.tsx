// 레지스트 입체(D-27, D-36, SCN-04): 기판 위에 남는 영역을 코어가 준 폴리곤 그대로 두께만큼 수직으로 밀어
// 올린다. 높이 배율은 1:1이고 모서리를 둥글리거나 경사를 주지 않는다. 윗모서리선은 코어의 컨투어 점을
// 윗면 높이에 놓은 것이고(형상에서 모서리를 뽑지 않는다), 타깃도 그 높이에 긋는다. 재질은 모두 조명이 없어
// 화면의 색이 토큰 값과 같다. 무늬 단위(1 = 100 nm)이고 창의 중심이 원점이다.
//
// `clip`이 있으면(단면) 평면이 자르는 쪽의 기판, 레지스트, 선이 숨는다.

import { useEffect, useMemo } from "react";
import { BoxGeometry, type Plane } from "three";
import { computeView, type ViewMeta } from "../../render/view";
import { LAYER, OVERLAY_3D, UNIT_NM, waferToScene } from "../coords";
import type { Dimension } from "../DimLine";
import type { Anchor } from "../LabelProjector";
import { contourSegments, patternSize } from "../pattern";
import { SUBSTRATE_DEPTH_NM } from "../section";
import { extrudeResist, slabRect } from "../shapes";
import { NOT_COMPUTED_OPACITY, type SceneColors } from "../tokens";
import type { SceneResult } from "../useResult";
import { Hairlines, OverlayLines } from "./OverlayLines";

const UNIT = UNIT_NM.pattern;

/** 타깃 점선의 한 칸은 창 한 변의 1/120이다(빛의 세기 지도와 같다). */
const DASHES_PER_SIDE = 120;

/** 치수선이 입체에서 떨어진 거리와 눈금의 반 길이(창 한 변에 대한 비) */
const BAR_OFFSET = 0.06;
const BAR_TICK = 0.0125;

/**
 * 두께의 세로 치수선: 기판의 윗면에서 레지스트의 윗면까지다. 자리는 창의 앞 오른쪽 모서리이고, 단면에서는
 * 잘린 면의 화면 오른쪽 끝이다(가로 컷은 +x 끝, 왼쪽에서 보는 세로 컷은 앞쪽 끝). 라벨은 그 오른쪽에 선다.
 */
export function thicknessBar(
  meta: ViewMeta & { resist_thickness_nm: number },
  cut: { orientation: "horizontal" | "vertical"; position_nm: number } | null,
): { dimension: Dimension; anchor: Anchor; tick: number } {
  const { cx, cy, halfWidth } = computeView("roi", meta);
  const side = (2 * halfWidth) / UNIT;
  const out = BAR_OFFSET * side;
  const [x, y] =
    cut === null
      ? [halfWidth, -halfWidth]
      : cut.orientation === "horizontal"
        ? [halfWidth, cut.position_nm - cy]
        : [cut.position_nm - cx, -halfWidth];
  const from = waferToScene(x, y, 0, UNIT);
  const to = waferToScene(x, y, meta.resist_thickness_nm, UNIT);
  // 세로 컷은 -x 쪽에서 보므로 화면의 오른쪽이 앞(+z)이다.
  const offset: Dimension["offset"] =
    cut?.orientation === "vertical" ? [0, 0, out] : [out, 0, 0];
  const id = "dim-thickness";
  return {
    dimension: { id, from, to, offset },
    anchor: {
      id,
      position: [
        from[0] + offset[0],
        (from[1] + to[1]) / 2,
        from[2] + offset[2],
      ],
      align: "start",
    },
    tick: BAR_TICK * side,
  };
}

export function Resist({
  result: { meta, resist },
  colors,
  dimmed = false,
  clip = null,
}: {
  result: SceneResult;
  colors: SceneColors;
  /** 계산되지 않음 */
  dimmed?: boolean;
  /** 단면의 평면. 배열의 평면 값이 바뀌면 바꾼 쪽이 `invalidate()`한다. */
  clip?: Plane[] | null;
}) {
  const side = patternSize(meta);
  const thickness = meta.resist_thickness_nm;
  const { cx, cy } = computeView("roi", meta);
  const state = resist?.state;

  // 결과가 바뀔 때마다 새로 만든다. `geometry`로 넘긴 것은 R3F가 버리지 않는다.
  const solid = useMemo(() => {
    if (!resist || resist.state === "all_removed") return null;
    if (resist.state === "all_resist") {
      const { size, center } = slabRect(resist.windowNm, thickness, UNIT);
      return new BoxGeometry(...size).translate(...center);
    }
    return extrudeResist(resist, thickness, UNIT);
  }, [resist, thickness]);
  useEffect(() => () => solid?.dispose(), [solid]);

  const rim = useMemo(
    () =>
      resist?.state === "patterned"
        ? contourSegments(
            resist.linePoints,
            resist.lineOffsets,
            computeView("roi", meta),
            UNIT,
            thickness + LAYER.contour,
          )
        : null,
    [resist, meta, thickness],
  );
  const target = useMemo(
    () =>
      resist
        ? contourSegments(
            resist.targetPoints,
            resist.targetOffsets,
            computeView("roi", meta),
            UNIT,
            // 남은 것이 없으면 기판에 놓는다. 빈 곳의 90 nm 위에 띄우지 않는다.
            (resist.state === "all_removed" ? 0 : thickness) + LAYER.target,
          )
        : null,
    [resist, meta, thickness],
  );

  if (!resist) return null;
  // `transparent`를 바꾸면 재질을 새로 만든다(key).
  const material = {
    transparent: dimmed,
    opacity: dimmed ? NOT_COMPUTED_OPACITY : 1,
    toneMapped: false,
    clippingPlanes: clip,
  };
  const top = colors["scene-resist"];
  const wall = colors["scene-resist-side"];
  // 압출은 재질 그룹이 둘(윗면·아랫면, 옆면)이고, 상자는 여섯(+x, -x, +y, -y, +z, -z)이다.
  const faces =
    state === "all_resist" ? [wall, wall, top, top, wall, wall] : [top, wall];
  const depth = SUBSTRATE_DEPTH_NM / UNIT;
  const dash = side / DASHES_PER_SIDE;

  return (
    <group>
      {/* 기판. 윗면이 높이 0이고, 옆면은 어두워 잘리지 않아도 두께가 읽힌다. */}
      <mesh position-y={-depth / 2}>
        <boxGeometry args={[side, depth, side]} />
        <meshBasicMaterial
          key={String(dimmed)}
          {...material}
          color={colors["scene-substrate"]}
        />
      </mesh>
      {/* 코어의 좌표는 웨이퍼의 것이라 창의 중심만큼 옮긴다. */}
      <group position={[-cx / UNIT, 0, cy / UNIT]}>
        {solid && (
          <mesh key={`${state}-${dimmed}`} geometry={solid}>
            {faces.map((color, i) => (
              <meshBasicMaterial
                // biome-ignore lint/suspicious/noArrayIndexKey: 재질의 자리가 곧 그룹 번호다.
                key={i}
                attach={`material-${i}`}
                {...material}
                color={color}
              />
            ))}
          </mesh>
        )}
      </group>
      {target && target.length > 0 && (
        <OverlayLines
          segments={target}
          color={colors["overlay-line"]}
          haloColor={colors["overlay-halo"]}
          width={OVERLAY_3D.target}
          dash={{ size: dash, gap: dash }}
          order={OVERLAY_3D.order.target}
          clip={clip}
        />
      )}
      {/* 타깃보다 먼저 그린다. 같은 자리에서는 타깃의 점선이 위에 서고 윗모서리는 그 틈으로 보인다. */}
      {rim && rim.length > 0 && (
        <Hairlines
          segments={rim}
          color={colors["overlay-before"]}
          order={OVERLAY_3D.order.contour}
          clip={clip}
        />
      )}
    </group>
  );
}
