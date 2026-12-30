// 마스크 무늬: 계산한 마스크 래스터의 관심 영역을 평면에 놓는다. 석영(어두운 유리) 위의 크롬(밝은 금속)이고
// 투과율 50%에서 가른다(D-42 L10). 2D의 마스크 패널은 투과율의 값을 회색으로 보이고, 3D는 물건의 모습을
// 보인다. 무늬 단위(1 = 100 nm)이고 창의 중심이 원점이다.

import { useThree } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import type { DataTexture } from "three";
import { computeView } from "../../render/view";
import { dimMaterial } from "../dim";
import { patternSize } from "../pattern";
import {
  coverageBytes,
  makeCoverageTexture,
  maskMaterial,
  roiTransform,
  setMaskColors,
} from "../textures";
import type { SceneColors } from "../tokens";
import type { SceneResult } from "../useResult";

export function MaskMap({
  result,
  colors,
  dimmed = false,
}: {
  result: SceneResult;
  colors: SceneColors;
  /** 계산되지 않음 */
  dimmed?: boolean;
}) {
  return result.mask ? (
    <Plane
      values={result.mask}
      meta={result.meta}
      colors={colors}
      dimmed={dimmed}
    />
  ) : null;
}

/**
 * `useMapMaterial`과 같은 규칙: 격자의 크기가 같으면 텍스처와 재질을 다시 쓰고 내용과 유니폼만 바꾼다.
 * 슬라이더를 끄는 동안 GPU 자원을 새로 만들지 않는다(T-02.1-42).
 */
function useMaskMaterial(
  values: Float32Array,
  meta: SceneResult["meta"],
  colors: SceneColors,
  dimmed: boolean,
) {
  const [width, height] = meta.display_grid;
  const initialColors = useRef(colors);
  const material = useMemo(
    () =>
      maskMaterial(makeCoverageTexture(width, height), initialColors.current),
    [width, height],
  );
  useEffect(
    () => () => {
      (material.uniforms.coverage.value as DataTexture).dispose();
      material.dispose();
    },
    [material],
  );
  const invalidate = useThree((s) => s.invalidate);
  useLayoutEffect(() => {
    setMaskColors(material, colors);
    dimMaterial(material, dimmed);
    // 셰이더 재질은 `material.opacity`를 스스로 넘기지 않는다.
    material.uniforms.opacity.value = material.opacity;
    invalidate();
  }, [material, colors, dimmed, invalidate]);
  useLayoutEffect(() => {
    const texture = material.uniforms.coverage.value as DataTexture;
    (texture.image.data as Uint8Array).set(
      coverageBytes(values, width, height),
    );
    texture.needsUpdate = true;
    const { offset, repeat } = roiTransform(computeView("roi", meta), meta);
    material.uniforms.offset.value.set(...offset);
    material.uniforms.repeat.value.set(...repeat);
    invalidate();
  }, [material, values, meta, width, height, invalidate]);
  return material;
}

function Plane({
  values,
  meta,
  colors,
  dimmed,
}: {
  values: Float32Array;
  meta: SceneResult["meta"];
  colors: SceneColors;
  dimmed: boolean;
}) {
  const material = useMaskMaterial(values, meta, colors, dimmed);
  const side = patternSize(meta);
  return (
    // XY에 만든 평면을 눕힌다(coords.ts). 재질은 훅이 버린다. `dispose={null}`을 두면 자식 형상까지 남는다.
    <mesh rotation-x={-Math.PI / 2} material={material}>
      <planeGeometry args={[side, side]} />
    </mesh>
  );
}
