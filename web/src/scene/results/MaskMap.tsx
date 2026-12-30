// 마스크 무늬: 계산한 마스크 래스터의 관심 영역을 평면에 놓는다. 색은 2D의 마스크 패널과 같은
// `maskLut`다. 무늬 단위(1 = 100 nm)이고 창의 중심이 원점이다.

import { patternSize } from "../pattern";
import { maskBytes } from "../textures";
import type { SceneResult } from "../useResult";
import { useMapMaterial } from "./useMapMaterial";

export function MaskMap({ result }: { result: SceneResult }) {
  return result.mask ? <Plane values={result.mask} meta={result.meta} /> : null;
}

function Plane({
  values,
  meta,
}: {
  values: Float32Array;
  meta: SceneResult["meta"];
}) {
  const material = useMapMaterial(values, meta, maskBytes);
  const side = patternSize(meta);
  return (
    // XY에 만든 평면을 눕힌다(coords.ts).
    <mesh rotation-x={-Math.PI / 2} material={material} dispose={null}>
      <planeGeometry args={[side, side]} />
    </mesh>
  );
}
