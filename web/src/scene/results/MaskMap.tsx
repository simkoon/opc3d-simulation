// 마스크 무늬: 계산한 마스크 래스터의 관심 영역을 평면에 놓는다. 색은 2D의 마스크 패널과 같은
// `maskLut`다. 무늬 단위(1 = 100 nm)이고 창의 중심이 원점이다.

import { patternSize } from "../pattern";
import { maskBytes } from "../textures";
import { NOT_COMPUTED_OPACITY } from "../tokens";
import type { SceneResult } from "../useResult";
import { useMapMaterial } from "./useMapMaterial";

export function MaskMap({
  result,
  dimmed = false,
}: {
  result: SceneResult;
  /** 계산되지 않음 */
  dimmed?: boolean;
}) {
  return result.mask ? (
    <Plane values={result.mask} meta={result.meta} dimmed={dimmed} />
  ) : null;
}

function Plane({
  values,
  meta,
  dimmed,
}: {
  values: Float32Array;
  meta: SceneResult["meta"];
  dimmed: boolean;
}) {
  const material = useMapMaterial(
    values,
    meta,
    maskBytes,
    dimmed ? NOT_COMPUTED_OPACITY : 1,
  );
  const side = patternSize(meta);
  return (
    // XY에 만든 평면을 눕힌다(coords.ts). 재질은 훅이 버린다. `dispose={null}`을 두면 자식 형상까지 남는다.
    <mesh rotation-x={-Math.PI / 2} material={material}>
      <planeGeometry args={[side, side]} />
    </mesh>
  );
}
