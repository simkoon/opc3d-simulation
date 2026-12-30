import { act, createRoot, extend } from "@react-three/fiber";
import { createElement, type ReactNode } from "react";
import * as THREE from "three";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PupilData } from "../../compute/types";
import type { SceneColors } from "../tokens";
import { Orders } from "./Orders";
import { SourceDisc } from "./SourceDisc";

// 장면에서 사라지는 메시의 GPU 자원(WR-34). R3F는 `dispose={null}`을 자식에게 물려주어, 그 안의 JSX
// 재질이 버려지지 않는다. 그리지 않는 가짜 렌더러로 마운트하고 떼어 `dispose`가 불렸는지 센다.

const colors = new Proxy({} as SceneColors, { get: () => "#88aaff" });

const source = [{ r_in: 0.5, r_out: 0.8, start_deg: 0, span_deg: 360 }];

beforeAll(() => {
  extend(THREE as unknown as Parameters<typeof extend>[0]);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});
afterAll(() => vi.unstubAllGlobals());

const noop = () => {};

async function mountAndRemove(element: ReactNode) {
  const canvas = { width: 100, height: 100, style: {} } as HTMLCanvasElement;
  const root = createRoot(canvas);
  await root.configure({
    frameloop: "never",
    size: { width: 100, height: 100, top: 0, left: 0 },
    gl: {
      render: noop,
      setSize: noop,
      setPixelRatio: noop,
      renderLists: { dispose: noop },
      forceContextLoss: noop,
    } as unknown as THREE.WebGLRenderer,
  });
  let store!: ReturnType<typeof root.render>;
  await act(async () => {
    store = root.render(element);
  });
  const materials: THREE.Material[] = [];
  const geometries: THREE.BufferGeometry[] = [];
  store.getState().scene.traverse((object) => {
    const { material, geometry } = object as THREE.Mesh;
    if (material) materials.push(...[material].flat());
    if (geometry) geometries.push(geometry);
  });
  const disposed = new Map<object, number>();
  for (const resource of new Set([...materials, ...geometries])) {
    disposed.set(resource, 0);
    // three의 타입은 이벤트 이름을 클래스마다 따로 적는다.
    (resource as THREE.EventDispatcher<{ dispose: object }>).addEventListener(
      "dispose",
      () => disposed.set(resource, (disposed.get(resource) ?? 0) + 1),
    );
  }
  await act(async () => {
    root.render(null);
  });
  // R3F는 버리기를 한가한 때로 미룬다.
  await new Promise((done) => setTimeout(done, 100));
  const count = (list: object[]) =>
    [...new Set(list)].map((resource) => disposed.get(resource));
  return { materials: count(materials), geometries: count(geometries) };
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
