// 시험용: 그리지 않는 가짜 렌더러로 R3F의 트리를 마운트한다. 재질과 형상이 언제 만들어지고 버려지는지
// GPU 없이 본다. 제품 코드는 가져오지 않는다.

import { act, createRoot, extend } from "@react-three/fiber";
import type { ReactNode } from "react";
import * as THREE from "three";

const noop = () => {};

export async function mountScene(element: ReactNode) {
  extend(THREE as unknown as Parameters<typeof extend>[0]);
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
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
  const render = async (next: ReactNode) => {
    await act(async () => {
      store = root.render(next);
    });
    // R3F는 버리기를 한가한 때로 미룬다.
    await new Promise((done) => setTimeout(done, 100));
  };
  await render(element);

  /** 지금 장면에 있는 재질과 형상. 같은 것은 한 번만 */
  const resources = () => {
    const materials = new Set<THREE.Material>();
    const geometries = new Set<THREE.BufferGeometry>();
    store.getState().scene.traverse((object) => {
      const { material, geometry } = object as THREE.Mesh;
      if (material) for (const m of [material].flat()) materials.add(m);
      if (geometry) geometries.add(geometry);
    });
    return { materials: [...materials], geometries: [...geometries] };
  };
  return { render, resources };
}

/** `dispose` 이벤트의 수를 센다. */
export function disposals(resource: object): () => number {
  let count = 0;
  // three의 타입은 이벤트 이름을 클래스마다 따로 적는다.
  (resource as THREE.EventDispatcher<{ dispose: object }>).addEventListener(
    "dispose",
    () => {
      count += 1;
    },
  );
  return () => count;
}
