// 기본 시점의 구도(02.1-UI-SPEC "Scanner Model"). 1280 x 720 화면에서 3D 장면 상자는 912 x 544다.
// 카메라와 광선은 WebGL 없이 돈다.

import {
  type BufferGeometry,
  DoubleSide,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  Ray,
  Raycaster,
  Vector3,
} from "three";
import { describe, expect, it } from "vitest";
import type { Station } from "../state/viewState";
import { FOV_DEG, poseToLookAt, stationPose } from "./controls";
import { CORE_RADIUS } from "./dimensions";
import {
  buildParts,
  coreRuns,
  labelAnchors,
  type PartGeometry,
  reticlePatternRect,
  waferPatternRect,
} from "./parts";

const WIDTH = 912;
const HEIGHT = 544;
/** 왼쪽 위의 축척 배지(8px 안쪽, 312 x 42) */
const BADGE = { right: 321, bottom: 51 };

const scene = buildParts();
const all = [...scene.parts, scene.support];

function overviewCamera(
  width = WIDTH,
  height = HEIGHT,
  station: Station = "overview",
): PerspectiveCamera {
  const aspect = width / height;
  const { position, target } = poseToLookAt(
    stationPose(station, { halfWidthNm: 1, halfHeightNm: 1 }, aspect),
  );
  const camera = new PerspectiveCamera(FOV_DEG, aspect, 0.1, 50);
  camera.position.set(...position);
  camera.lookAt(...target);
  camera.updateMatrixWorld();
  camera.updateProjectionMatrix();
  return camera;
}

const camera = overviewCamera();

/** 화면 px (왼쪽 위가 0) */
function toPixels(point: Vector3): { x: number; y: number } {
  const ndc = point.clone().project(camera);
  return { x: ((ndc.x + 1) / 2) * WIDTH, y: ((1 - ndc.y) / 2) * HEIGHT };
}

function vertices(geometry: BufferGeometry): Vector3[] {
  const position = geometry.getAttribute("position");
  return Array.from({ length: position.count }, (_, i) =>
    new Vector3().fromBufferAttribute(position, i),
  );
}

function corners(part: PartGeometry): Vector3[] {
  return part.faces.flatMap(({ geometry }) => {
    geometry.computeBoundingBox();
    const box = geometry.boundingBox;
    if (!box) return [];
    return [box.min.x, box.max.x].flatMap((x) =>
      [box.min.y, box.max.y].flatMap((y) =>
        [box.min.z, box.max.z].map((z) => new Vector3(x, y, z)),
      ),
    );
  });
}

/** 레티클 무늬 자리의 10 x 10 점 가운데 조명계에 가려 보이지 않는 것 */
function hiddenReticlePoints(from: PerspectiveCamera): string[] {
  const material = new MeshBasicMaterial({ side: DoubleSide });
  const blockers = scene.parts
    .filter((p) => p.id === "illuminator")
    .flatMap((p) => p.faces.filter((f) => f.role !== "glass"))
    .map((f) => new Mesh(f.geometry, material));
  const raycaster = new Raycaster();
  const { center, side } = reticlePatternRect;
  const hidden: string[] = [];
  for (let i = 0; i < 10; i += 1) {
    for (let j = 0; j < 10; j += 1) {
      const point = new Vector3(
        center[0] - side / 2 + ((i + 0.5) * side) / 10,
        center[1],
        center[2] - side / 2 + ((j + 0.5) * side) / 10,
      );
      const toPoint = point.clone().sub(from.position);
      raycaster.set(from.position, toPoint.clone().normalize());
      raycaster.far = toPoint.length() - 1e-4;
      if (raycaster.intersectObjects(blockers).length > 0) {
        hidden.push(`${point.x.toFixed(3)},${point.z.toFixed(3)}`);
      }
    }
  }
  return hidden;
}

describe("1280 x 720의 기본 시점", () => {
  it("레티클 무늬 자리가 조명계에 가리지 않는다", () => {
    expect(hiddenReticlePoints(camera)).toEqual([]);
  });

  it.each(all.map((p) => [p.id, p] as const))(
    "%s가 캔버스 안에 든다",
    (_, part) => {
      for (const corner of corners(part)) {
        const ndc = corner.clone().project(camera);
        expect(Math.abs(ndc.x)).toBeLessThanOrEqual(1);
        expect(Math.abs(ndc.y)).toBeLessThanOrEqual(1);
      }
    },
  );

  it("부품의 면이 축척 배지 밑에 깔리지 않는다", () => {
    for (const part of all) {
      for (const { geometry } of part.faces) {
        for (const vertex of vertices(geometry)) {
          const at = toPixels(vertex);
          expect(at.x > BADGE.right || at.y > BADGE.bottom, part.id).toBe(true);
        }
      }
    }
  });

  it("웨이퍼의 화면 폭이 110 CSS px 이상이다", () => {
    const wafer = scene.parts
      .find((p) => p.id === "stage")
      ?.faces.find((f) => f.role === "wafer");
    if (!wafer) throw new Error("웨이퍼 원판이 없다");
    const xs = vertices(wafer.geometry).map((v) => toPixels(v).x);
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThanOrEqual(110);
  });

  it("여섯 부품의 라벨의 점이 캔버스 가장자리에서 8px 넘게 안쪽이다", () => {
    for (const [id, anchor] of Object.entries(labelAnchors)) {
      const at = toPixels(new Vector3(...anchor));
      expect(at.x, id).toBeGreaterThan(8);
      expect(at.x, id).toBeLessThan(WIDTH - 8);
      expect(at.y, id).toBeGreaterThan(8);
      expect(at.y, id).toBeLessThan(HEIGHT - 8);
    }
  });

  it("부품은 위아래에 2% 이상을 남기고 오른쪽 라벨의 자리를 넘지 않는다", () => {
    for (const part of scene.parts) {
      for (const { geometry } of part.faces) {
        for (const vertex of vertices(geometry)) {
          const at = toPixels(vertex);
          expect(at.y, part.id).toBeGreaterThanOrEqual(HEIGHT * 0.02);
          expect(at.y, part.id).toBeLessThanOrEqual(HEIGHT * 0.98);
          expect(at.x, part.id).toBeLessThanOrEqual(WIDTH * 0.8);
        }
      }
    }
  });

  it("웨이퍼 무늬 자리의 앞쪽 절반이 후드와 렌즈에 가리지 않는다", () => {
    const material = new MeshBasicMaterial({ side: DoubleSide });
    const blockers = scene.parts
      .filter((p) => p.id === "hood" || p.id === "lens")
      .flatMap((p) => p.faces.map((f) => new Mesh(f.geometry, material)));
    const raycaster = new Raycaster();
    const { center, side } = waferPatternRect;
    const blocked: string[] = [];
    // 앞쪽 절반(z가 +인 쪽)에 고르게 놓은 5 x 5 점
    for (let i = 0; i < 5; i += 1) {
      for (let j = 0; j < 5; j += 1) {
        const point = new Vector3(
          center[0] - side / 2 + ((i + 0.5) * side) / 5,
          center[1],
          center[2] + ((j + 0.5) * side) / 10,
        );
        const toPoint = point.clone().sub(camera.position);
        raycaster.set(camera.position, toPoint.clone().normalize());
        raycaster.far = toPoint.length() - 1e-4;
        if (raycaster.intersectObjects(blockers).length > 0) {
          blocked.push(`${point.x.toFixed(3)},${point.z.toFixed(3)}`);
        }
      }
    }
    expect(blocked).toEqual([]);
  });
});

describe("좁은 화면(390 x 844의 장면 상자 358 x 405)의 기본 시점", () => {
  const narrow = overviewCamera(358, 405);

  it("레티클 무늬 자리가 조명계에 가리지 않는다", () => {
    expect(hiddenReticlePoints(narrow)).toEqual([]);
  });

  it("모든 부품이 캔버스 안에 든다", () => {
    for (const part of all) {
      for (const corner of corners(part)) {
        const ndc = corner.clone().project(narrow);
        expect(Math.abs(ndc.x), part.id).toBeLessThanOrEqual(1);
        expect(Math.abs(ndc.y), part.id).toBeLessThanOrEqual(1);
      }
    }
  });
});

// 계산 결과가 놓이는 자리가 가장 잘 보여야 한다(D-42 L5). 반투명한 물과 유리도 가리는 것으로 센다. 색이
// 섞이면 2D와 다른 색이 된다.
describe("무늬의 가운데를 가리는 것이 없다", () => {
  const linspace = (half: number, count: number) =>
    Array.from(
      { length: count },
      (_, i) => -half + (2 * half * i) / (count - 1),
    );

  /** 무늬 자리의 [x, z] 상대 좌표를 장면의 점으로 */
  const on = (rect: typeof waferPatternRect, x: number, z: number) =>
    new Vector3(rect.center[0] + x, rect.center[1], rect.center[2] + z);

  /** 가운데 정사각(한 변의 60%)과 두 축의 띠(폭 30%, 끝에서 끝까지) */
  function middle(): Vector3[] {
    const half = waferPatternRect.side / 2;
    const points: Vector3[] = [];
    for (const x of linspace(0.6 * half, 7)) {
      for (const z of linspace(0.6 * half, 7)) {
        points.push(on(waferPatternRect, x, z));
      }
    }
    for (const narrow of linspace(0.3 * half, 5)) {
      for (const long of linspace(half, 15)) {
        points.push(on(waferPatternRect, narrow, long));
        points.push(on(waferPatternRect, long, narrow));
      }
    }
    return points;
  }

  it.each(["overview", "stage"] as const)(
    "%s 정거장에서 웨이퍼 무늬의 가운데와 두 축의 띠가 후드, 물, 렌즈에 가리지 않는다",
    (station) => {
      const from = overviewCamera(WIDTH, HEIGHT, station);
      const material = new MeshBasicMaterial({ side: DoubleSide });
      const blockers = scene.parts
        .filter((p) => p.id === "hood" || p.id === "lens")
        .flatMap((p) => p.faces.map((f) => new Mesh(f.geometry, material)));
      const raycaster = new Raycaster();
      const blocked: string[] = [];
      for (const point of middle()) {
        const toPoint = point.clone().sub(from.position);
        raycaster.set(from.position, toPoint.clone().normalize());
        raycaster.far = toPoint.length() - 1e-4;
        if (raycaster.intersectObjects(blockers).length > 0) {
          blocked.push(`${point.x.toFixed(3)},${point.z.toFixed(3)}`);
        }
      }
      expect(blocked).toEqual([]);
    },
  );

  it.each(["overview", "reticle", "stage"] as const)(
    "%s 정거장에서 두 무늬가 심선에 가리지 않는다",
    (station) => {
      const from = overviewCamera(WIDTH, HEIGHT, station).position;
      const hidden: string[] = [];
      for (const rect of [reticlePatternRect, waferPatternRect]) {
        // 5 x 5 칸의 가운데
        const steps = linspace((rect.side / 2) * 0.8, 5);
        for (const x of steps) {
          for (const z of steps) {
            const point = on(rect, x, z);
            const length = from.distanceTo(point);
            const sight = new Ray(from, point.clone().sub(from).normalize());
            for (const run of coreRuns()) {
              for (let i = 1; i < run.length; i += 1) {
                const nearest = new Vector3();
                const gap = sight.distanceSqToSegment(
                  new Vector3(...run[i - 1]),
                  new Vector3(...run[i]),
                  nearest,
                );
                if (
                  gap < CORE_RADIUS * CORE_RADIUS &&
                  from.distanceTo(nearest) < length - 1e-4
                ) {
                  hidden.push(`${point.x.toFixed(3)},${point.y.toFixed(3)}`);
                }
              }
            }
          }
        }
      }
      expect(hidden).toEqual([]);
    },
  );
});
