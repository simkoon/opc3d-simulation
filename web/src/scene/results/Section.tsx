// 단면(SCN-04, D-27). 지금의 컷라인에서 잘라 카메라 쪽 절반을 `clippingPlanes`로 숨기고, 잘린 면을 채운다.
// 새 위치 상태는 없다: 2D의 컷라인, 주소의 `cut`과 같은 하나다. 그려 둔 것이 지금 것이 아니면 2D와 같이
// 그려 둔 표본의 자리에서 자른다. 잘린 레지스트의 구간은 코어가 컷라인 위에서
// 준 `intervals`뿐이고 컨투어나 폴리곤과의 교차를 여기에서 구하지 않는다.
//
// 같은 결과에서 컷라인을 옮기면 평면은 즉시 움직이고, 잘린 면은 워커의 답이 온 뒤에 그 답의 자리에 선다.

import { useThree } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo } from "react";
import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  Plane,
  Vector3,
} from "three";
import type { CutPosition } from "../../compute/types";
import { computeView } from "../../render/view";
import { roiCut, selectDrawnLive, useSimStore } from "../../store/simStore";
import { UNIT_NM } from "../coords";
import { capRects, type Rect3, sectionPlane, substrateCap } from "../section";
import { NOT_COMPUTED_OPACITY, type SceneColors } from "../tokens";
import type { SceneResult } from "../useResult";
import { Hairlines } from "./OverlayLines";

const UNIT = UNIT_NM.pattern;

/** 그려 둔 결과를 자르는 컷라인. 레지스트 표시에서 단면을 켰을 때만 있다. */
export function useSectionCut(drawn: SceneResult | null): CutPosition | null {
  const on = useSimStore((s) => s.view.show === "resist" && s.view.section);
  const cutline = useSimStore((s) => s.cutline);
  const live = useSimStore((s) => selectDrawnLive(s, drawn?.version));
  return useMemo(
    () => (on && drawn ? roiCut(cutline, live, drawn.cut, drawn.meta) : null),
    [on, cutline, live, drawn],
  );
}

/**
 * 컷라인의 단면 평면. 창의 중심을 원점에 둔 장면의 좌표다. 창은 그려 둔 결과의 것이다. 단면이 아니면
 * null이다.
 */
export function useSectionClip(
  cut: CutPosition | null,
  meta: SceneResult["meta"] | null,
): Plane[] | null {
  const invalidate = useThree((s) => s.invalidate);
  // 같은 평면의 값을 고친다. 재질은 배열이 그대로라 다시 만들지 않는다.
  const planes = useMemo(() => [new Plane()], []);
  useLayoutEffect(() => {
    if (!cut || !meta) return;
    const { normal, constant } = sectionPlane(cut, UNIT);
    const { cx, cy } = computeView("roi", meta);
    planes[0].normal.set(...normal);
    planes[0].constant = constant;
    planes[0].translate(new Vector3(-cx / UNIT, 0, cy / UNIT));
    invalidate();
  }, [cut, meta, planes, invalidate]);
  return cut && meta ? planes : null;
}

/** 사각형들을 삼각형 둘씩으로 */
function faceGeometry(rects: Rect3[]): BufferGeometry {
  const geometry = new BufferGeometry().setAttribute(
    "position",
    new BufferAttribute(new Float32Array(rects.flat(2)), 3),
  );
  geometry.setIndex(
    rects.flatMap((_, i) => [0, 1, 2, 0, 2, 3].map((k) => 4 * i + k)),
  );
  return geometry;
}

/** 사각형 하나의 둘레(선분 넷) */
const outline = (rect: Rect3) =>
  new Float32Array(rect.flatMap((p, i) => [...p, ...rect[(i + 1) % 4]]));

/** 잘린 면: 레지스트의 구간과 기판. 잘린 면의 재질에는 클리핑을 걸지 않는다. */
export function Section({
  result: { meta, resist, cut },
  colors,
  dimmed = false,
  onIntervals,
}: {
  result: SceneResult;
  colors: SceneColors;
  /** 계산되지 않음 */
  dimmed?: boolean;
  /** 그린 레지스트 구간의 수를 알린다. 그리지 않으면 null이다. */
  onIntervals: (count: number | null) => void;
}) {
  const thickness = meta.resist_thickness_nm;
  const shown = useMemo(() => {
    if (!cut || !resist) return null;
    const at = { orientation: cut.orientation, position_nm: cut.positionNm };
    const substrate = substrateCap(resist.windowNm, at, UNIT);
    return {
      rects: capRects(cut.intervals, at, thickness, UNIT),
      substrate,
      border: outline(substrate),
    };
  }, [cut, resist, thickness]);

  const solid = useMemo(
    () => (shown?.rects.length ? faceGeometry(shown.rects) : null),
    [shown],
  );
  useEffect(() => () => solid?.dispose(), [solid]);
  const base = useMemo(
    () => (shown ? faceGeometry([shown.substrate]) : null),
    [shown],
  );
  useEffect(() => () => base?.dispose(), [base]);

  const drawn = shown ? shown.rects.length : null;
  useLayoutEffect(() => onIntervals(drawn), [drawn, onIntervals]);
  useLayoutEffect(() => () => onIntervals(null), [onIntervals]);

  if (!shown || !base) return null;
  const { cx, cy } = computeView("roi", meta);
  // `transparent`를 바꾸면 재질을 새로 만든다. `key`는 펼치는 객체에 넣지 않고 JSX에 직접 준다.
  const material = {
    transparent: dimmed,
    opacity: dimmed ? NOT_COMPUTED_OPACITY : 1,
    toneMapped: false,
    side: DoubleSide,
  };
  return (
    // 코어의 좌표는 웨이퍼의 것이라 창의 중심만큼 옮긴다.
    <group position={[-cx / UNIT, 0, cy / UNIT]}>
      <mesh geometry={base}>
        <meshBasicMaterial
          key={String(dimmed)}
          {...material}
          color={colors["scene-substrate"]}
        />
      </mesh>
      <Hairlines segments={shown.border} color={colors["scene-edge"]} />
      {solid && (
        <mesh geometry={solid}>
          <meshBasicMaterial
            key={String(dimmed)}
            {...material}
            color={colors["scene-resist-cut"]}
          />
        </mesh>
      )}
    </group>
  );
}
