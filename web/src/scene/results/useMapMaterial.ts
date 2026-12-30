// 코어의 배열 하나를 보이는 재질. 격자의 크기가 같으면 텍스처를 다시 쓰고 내용만 올린다. 슬라이더를
// 끄는 동안 GPU 자원을 새로 만들지 않는다(T-02.1-42).

import { useThree } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo } from "react";
import type { DataTexture } from "three";
import { computeView } from "../../render/view";
import { makeDataTexture, roiTransform, unlitMaterial } from "../textures";
import type { SceneResult } from "../useResult";

export function useMapMaterial(
  values: Float32Array,
  meta: SceneResult["meta"],
  toBytes: (
    values: Float32Array,
    width: number,
    height: number,
  ) => Uint8Array<ArrayBuffer>,
  /** 1보다 작으면 투명한 재질이다(계산되지 않음). */
  opacity: number,
) {
  const [width, height] = meta.display_grid;
  const material = useMemo(
    () =>
      unlitMaterial(
        makeDataTexture(new Uint8Array(width * height * 4), width, height),
      ),
    [width, height],
  );
  useEffect(
    () => () => {
      material.map?.dispose();
      material.dispose();
    },
    [material],
  );
  const invalidate = useThree((s) => s.invalidate);
  useLayoutEffect(() => {
    const transparent = opacity < 1;
    // `transparent`가 바뀌면 셰이더를 다시 골라야 한다.
    if (material.transparent !== transparent) material.needsUpdate = true;
    material.transparent = transparent;
    material.opacity = opacity;
    invalidate();
  }, [material, opacity, invalidate]);
  useLayoutEffect(() => {
    const texture = material.map as DataTexture;
    (texture.image.data as Uint8Array).set(toBytes(values, width, height));
    const { offset, repeat } = roiTransform(computeView("roi", meta), meta);
    texture.offset.set(...offset);
    texture.repeat.set(...repeat);
    texture.needsUpdate = true;
    invalidate();
  }, [material, values, meta, toBytes, width, height, invalidate]);
  return material;
}
