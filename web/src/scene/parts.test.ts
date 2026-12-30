// 장비 부품의 절차적 형상(02.1-14). three의 geometry는 WebGL 없이 만들어지므로 node에서 검사한다.

import { Box3, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import {
  PARTS,
  type PartId,
  RETICLE_PATTERN_SIDE_MM,
  RETICLE_SIDE_MM,
  WAFER_DIAMETER_MM,
  WAFER_PATTERN_SIDE_MM,
} from "./dimensions";
import {
  apertureCenter,
  apertureMaxRadius,
  beamPath,
  buildParts,
  type FaceRole,
  type PartGeometry,
  reticlePatternRect,
  sourceCenter,
  sourceRadius,
  waferPatternRect,
} from "./parts";

const scene = buildParts();
const IDS = Object.keys(PARTS) as PartId[];
const ROLES: FaceRole[] = ["body", "body-dim", "glass", "water", "wafer"];

function part(id: PartGeometry["id"]): PartGeometry {
  const found = scene.parts.find((p) => p.id === id);
  if (!found) throw new Error(`부품 ${id}이 없다`);
  return found;
}

function boxOf(faces: PartGeometry["faces"]): Box3 {
  const box = new Box3();
  for (const face of faces) {
    face.geometry.computeBoundingBox();
    if (face.geometry.boundingBox) box.union(face.geometry.boundingBox);
  }
  return box;
}

const faces = (id: PartGeometry["id"], role: FaceRole) =>
  part(id).faces.filter((f) => f.role === role);
const size = (box: Box3) => box.getSize(new Vector3());
const center = (box: Box3) => box.getCenter(new Vector3());

describe("buildParts", () => {
  it("여섯 부품마다 지시선이 닿는 점이 그 부품의 경계 상자 겉이나 안에 있다", () => {
    for (const id of IDS) {
      const { labelAnchor, faces: all } = part(id);
      expect(labelAnchor, id).toBeDefined();
      const box = boxOf(all).expandByScalar(1e-6);
      expect(
        box.containsPoint(new Vector3(...(labelAnchor ?? [NaN]))),
        id,
      ).toBe(true);
    }
    expect(part("tube").labelAnchor).toBeUndefined();
    expect(scene.support.labelAnchor).toBeUndefined();
  });

  it("여섯 부품과 전달관을 주고 모든 면에 아는 역할이 있다", () => {
    expect(scene.parts.map((p) => p.id).sort()).toEqual(
      [...IDS, "tube"].sort(),
    );
    for (const p of [...scene.parts, scene.support]) {
      expect(p.faces.length, p.id).toBeGreaterThan(0);
      for (const face of p.faces) {
        expect(ROLES, p.id).toContain(face.role);
        expect(face.geometry.getAttribute("position").count).toBeGreaterThan(0);
      }
      expect(
        p.edges.getAttribute("position").count,
        `${p.id}의 모서리선`,
      ).toBeGreaterThan(0);
    }
  });

  it.each(IDS)("%s의 경계 상자 중심이 PARTS의 중심 둘레에 있다", (id) => {
    const at = center(boxOf(part(id).faces)).toArray();
    for (const axis of [0, 1, 2]) {
      expect(Math.abs(at[axis] - PARTS[id].center[axis])).toBeLessThanOrEqual(
        PARTS[id].size[axis] / 2,
      );
    }
  });

  it("렌즈에 알이 일곱 개이고 조리개 고리의 자리가 경통 안에 있다", () => {
    expect(faces("lens", "glass")).toHaveLength(7);
    const lens = boxOf(part("lens").faces);
    expect(apertureCenter[1]).toBeGreaterThan(lens.min.y);
    expect(apertureCenter[1]).toBeLessThan(lens.max.y);
    expect(apertureMaxRadius).toBeGreaterThan(0);
    expect(apertureMaxRadius).toBeLessThan(PARTS.lens.radius ?? 0);
    // 조리개의 높이에 렌즈 알이 없다.
    for (const face of faces("lens", "glass")) {
      const box = boxOf([face]);
      expect(
        apertureCenter[1] < box.min.y || apertureCenter[1] > box.max.y,
      ).toBe(true);
    }
  });

  it("렌즈 경통은 카메라 쪽(+z)이 열려 있다", () => {
    const box = boxOf(faces("lens", "body"));
    expect(-box.min.z).toBeGreaterThan(0.2);
    expect(box.max.z).toBeLessThan(box.max.x * 0.4);
  });

  it("조명계에 알이 둘이고 광원 원판의 자리가 상자 안에 있다", () => {
    expect(faces("illuminator", "glass")).toHaveLength(2);
    const box = boxOf(part("illuminator").faces);
    expect(box.containsPoint(new Vector3(...sourceCenter))).toBe(true);
    expect(sourceRadius).toBeGreaterThan(0);
    expect(sourceRadius * 2).toBeLessThan(size(box).x);
  });

  it("레티클 유리판의 한 변이 152 mm다", () => {
    const plates = faces("reticle", "glass");
    expect(plates).toHaveLength(1);
    const s = size(boxOf(plates));
    expect(s.x).toBeCloseTo(RETICLE_SIDE_MM / 1000, 6);
    expect(s.z).toBeCloseTo(RETICLE_SIDE_MM / 1000, 6);
  });

  it("웨이퍼 원판의 지름이 300 mm이고 후드에 물이 있다", () => {
    const wafer = faces("stage", "wafer");
    expect(wafer).toHaveLength(1);
    const s = size(boxOf(wafer));
    expect(s.x).toBeCloseTo(WAFER_DIAMETER_MM / 1000, 3);
    expect(s.z).toBeCloseTo(WAFER_DIAMETER_MM / 1000, 3);
    expect(faces("hood", "water").length).toBeGreaterThan(0);
  });

  it("무늬 자리가 레티클 판과 웨이퍼 원판의 윗면 위에 있다", () => {
    for (const [rect, sideMm, plate] of [
      [reticlePatternRect, RETICLE_PATTERN_SIDE_MM, faces("reticle", "glass")],
      [waferPatternRect, WAFER_PATTERN_SIDE_MM, faces("stage", "wafer")],
    ] as const) {
      expect(rect.side).toBeCloseTo(sideMm / 1000, 9);
      const top = boxOf([...plate]).max.y;
      expect(rect.center[1]).toBeGreaterThan(top);
      expect(rect.center[1]).toBeLessThan(top + 0.003);
    }
  });

  it("레티클, 렌즈 알, 후드, 웨이퍼의 중심이 광축 위에 있다", () => {
    const onAxis = [
      ...faces("reticle", "glass"),
      ...faces("lens", "glass"),
      ...faces("stage", "wafer"),
    ].map((f) => center(boxOf([f])));
    for (const at of onAxis) {
      expect(at.x).toBeCloseTo(0, 6);
      expect(at.z).toBeCloseTo(0, 6);
    }
    // 후드와 물은 앞을 잘라 냈다. 좌우의 중심이 축이고 잘린 면이 축을 지난다.
    const hood = boxOf(part("hood").faces);
    expect(center(hood).x).toBeCloseTo(0, 6);
    expect(hood.max.z).toBeCloseTo(0, 3);
  });

  it("빛의 길이 레이저에서 와서 한 번 꺾여 웨이퍼까지 내려간다", () => {
    expect(beamPath).toHaveLength(6);
    const [laser, fold, ...down] = beamPath;
    expect(laser[1]).toBeCloseTo(fold[1], 9);
    expect(laser[0]).toBeLessThan(fold[0]);
    let above = fold[1];
    for (const at of down) {
      expect(at[0]).toBe(0);
      expect(at[2]).toBe(0);
      expect(at[1]).toBeLessThan(above);
      above = at[1];
    }
    expect(boxOf(part("laser").faces).max.x).toBeGreaterThanOrEqual(laser[0]);
  });

  it("분할 수를 줄이면 꼭짓점이 줄어든다", () => {
    const vertices = (segments: number) =>
      buildParts(segments).parts.reduce(
        (sum, p) =>
          sum +
          p.faces.reduce(
            (n, f) => n + f.geometry.getAttribute("position").count,
            0,
          ),
        0,
      );
    expect(vertices(32)).toBeLessThan(vertices(64));
  });
});
