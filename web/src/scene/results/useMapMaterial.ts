// 코어의 배열 하나를 보이는 재질. 격자의 크기가 같으면 텍스처를 다시 쓰고 내용만 올린다. 슬라이더를
// 끄는 동안 GPU 자원을 새로 만들지 않는다(T-02.1-42). 피치를 끌면 격자의 크기가 바뀔 수 있다. 텍스처의
// 크기는 바꿀 수 없어 텍스처만 새것으로 갈고, 재질은 한 번만 만든다: 버리면 셰이더 프로그램이 지워져 다시
// 컴파일한다.

import { useThree } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo, useState } from "react";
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
  const texture = useMemo(
    () => makeDataTexture(new Uint8Array(width * height * 4), width, height),
    [width, height],
  );
  useEffect(() => () => texture.dispose(), [texture]);
  const [material] = useState(() => unlitMaterial(texture));
  useEffect(() => () => material.dispose(), [material]);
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
    material.map = texture;
    (texture.image.data as Uint8Array).set(toBytes(values, width, height));
    const { offset, repeat } = roiTransform(computeView("roi", meta), meta);
    texture.offset.set(...offset);
    texture.repeat.set(...repeat);
    texture.needsUpdate = true;
    invalidate();
  }, [material, texture, values, meta, toBytes, width, height, invalidate]);
  return material;
}
