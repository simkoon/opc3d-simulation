import { createElement, type ReactNode } from "react";
import { describe, expect, it } from "vitest";
import type { PupilData } from "../../compute/types";
import { disposals, mountScene } from "../testRoot";
import type { SceneColors } from "../tokens";
import { Orders } from "./Orders";
import { SourceDisc } from "./SourceDisc";

// 장면에서 사라지는 메시의 GPU 자원(WR-34). R3F는 `dispose={null}`을 자식에게 물려주어, 그 안의 JSX
// 재질이 버려지지 않는다. 마운트하고 떼어 `dispose`가 불렸는지 센다.

const colors = new Proxy({} as SceneColors, { get: () => "#88aaff" });

const source = [{ r_in: 0.5, r_out: 0.8, start_deg: 0, span_deg: 360 }];

/** 마운트하고 뗀 뒤 재질과 형상마다 버린 수 */
async function mountAndRemove(element: ReactNode) {
  const scene = await mountScene(element);
  const { materials, geometries } = scene.resources();
  const counted = {
    materials: materials.map(disposals),
    geometries: geometries.map(disposals),
  };
  await scene.render(null);
  return {
    materials: counted.materials.map((count) => count()),
    geometries: counted.geometries.map((count) => count()),
  };
}

describe("장면에서 사라질 때의 GPU 자원", () => {
  it("광원 원판의 재질과 형상은 한 번씩 버려진다", async () => {
    const pupil = { na: 1.2, source } as PupilData;
    const { materials, geometries } = await mountAndRemove(
      createElement(SourceDisc, { pupil, colors }),
    );
    expect(materials).toEqual([1, 1]);
    expect(geometries).toEqual([1, 1]);
  });

  it("이어진 스펙트럼의 재질 셋과 형상 둘은 한 번씩 버려진다", async () => {
    const pupil: PupilData = {
      na: 1.2,
      source,
      content: {
        kind: "continuous",
        nx: 9,
        ny: 9,
        step: 0.5,
        background: false,
        magnitude: new Float32Array(81),
      },
    };
    const { materials, geometries } = await mountAndRemove(
      createElement(Orders, { pupil, naMax: 1.35, colors, arcStepDeg: 4 }),
    );
    // 바탕, 스펙트럼, 원뿔
    expect(materials).toEqual([1, 1, 1]);
    // 평면(바탕과 스펙트럼이 함께 쓴다), 원뿔
    expect(geometries).toEqual([1, 1]);
  });
});
