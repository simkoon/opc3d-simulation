import { createElement } from "react";
import type { MeshBasicMaterial, ShaderMaterial, Texture } from "three";
import type { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { describe, expect, it } from "vitest";
import { computeView } from "../render/view";
import { DimLine } from "./DimLine";
import { floorBar } from "./levels/PatternLevel";
import { LightMap } from "./results/LightMap";
import { MaskMap } from "./results/MaskMap";
import { OverlayLines } from "./results/OverlayLines";
import { disposals, mountScene } from "./testRoot";
import type { SceneColors } from "./tokens";
import type { SceneResult } from "./useResult";

// 끄는 동안 재질을 새로 만들지도 버리지도 않는다(WR-35, T-02.1-42). 버리면 셰이더 프로그램이 지워져
// 다음 프레임에 다시 컴파일된다. 피치가 200 nm를 넘으면 창이 피치를 따라 넓어져 치수선의 두 끝과 점선의
// 칸이 바뀐다.

/** 피치만 다른 주기 패턴의 창 */
const metaAt = (pitch: number) => ({
  tile_nm: [20 * pitch, 20 * pitch] as [number, number],
  boundary: "periodic" as const,
  dims: { pitch_nm: pitch, cd_nm: null, gap_nm: null },
  anchor_nm: [0, 0] as [number, number],
  display_grid: [480, 480] as [number, number],
});

describe("DimLine", () => {
  const element = (pitch: number) => {
    const { dimension, tick } = floorBar("dim-pattern-bar", metaAt(pitch));
    return createElement(DimLine, { dimension, tick, color: "#88aaff" });
  };

  it("창이 바뀌어도 같은 재질과 형상이고 점만 옮겨 간다", async () => {
    expect(computeView("roi", metaAt(300)).halfWidth).not.toBe(
      computeView("roi", metaAt(240)).halfWidth,
    );
    const scene = await mountScene(element(240));
    const before = scene.resources();
    const counts = [...before.materials, ...before.geometries].map(disposals);
    const points = () => [
      ...(scene.resources().geometries[0].getAttribute("instanceStart")
        .array as Float32Array),
    ];
    const first = points();

    await scene.render(element(300));
    const after = scene.resources();
    expect(after.materials[0]).toBe(before.materials[0]);
    expect(after.geometries[0]).toBe(before.geometries[0]);
    expect(counts.map((count) => count())).toEqual([0, 0]);
    expect(points()).not.toEqual(first);

    await scene.render(null);
    expect(counts.map((count) => count())).toEqual([1, 1]);
  });
});

describe("OverlayLines", () => {
  const segments = new Float32Array([0, 0, 0, 1, 0, 0]);
  const element = (size: number) =>
    createElement(OverlayLines, {
      segments,
      color: "#ffffff",
      haloColor: "#000000",
      width: { core: 2, halo: 5 },
      dash: { size, gap: size },
      order: 1,
    });

  it("점선의 칸이 바뀌어도 같은 재질이고 칸만 고친다", async () => {
    const scene = await mountScene(element(0.1));
    const before = scene.resources().materials as LineMaterial[];
    const counts = before.map(disposals);

    await scene.render(element(0.2));
    const after = scene.resources().materials as LineMaterial[];
    // 후광과 심
    expect(after).toHaveLength(2);
    after.forEach((material, i) => {
      expect(material).toBe(before[i]);
      expect([material.dashSize, material.gapSize]).toEqual([0.2, 0.2]);
    });
    expect(counts.map((count) => count())).toEqual([0, 0]);
  });
});

describe("지도의 재질", () => {
  const colors = new Proxy({} as SceneColors, { get: () => "#88aaff" });
  /** 표시 격자만 다른 결과 */
  const result = (size: number) =>
    ({
      meta: { ...metaAt(300), display_grid: [size, size] },
      aerial: new Float32Array(size * size),
      mask: new Float32Array(size * size),
      resist: null,
    }) as unknown as SceneResult;

  it.each([
    [
      "빛의 세기",
      (size: number) =>
        createElement(LightMap, { result: result(size), colors }),
      (material: unknown) => (material as MeshBasicMaterial).map as Texture,
    ],
    [
      "마스크",
      (size: number) =>
        createElement(MaskMap, { result: result(size), colors }),
      (material: unknown) =>
        (material as ShaderMaterial).uniforms.coverage.value as Texture,
    ],
  ])(
    "%s 지도는 격자의 크기가 바뀌면 텍스처만 간다",
    async (_, element, map) => {
      const scene = await mountScene(element(8));
      const [material] = scene.resources().materials;
      const first = map(material);
      const counts = {
        material: disposals(material),
        texture: disposals(first),
      };

      await scene.render(element(16));
      expect(scene.resources().materials[0]).toBe(material);
      expect(counts.material()).toBe(0);
      expect(map(material)).not.toBe(first);
      expect((map(material).image as { width: number }).width).toBe(16);
      expect(counts.texture()).toBe(1);
    },
  );
});
