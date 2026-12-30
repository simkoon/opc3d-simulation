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
  beamPoints,
  buildParts,
  coreRuns,
  type FaceRole,
  HEIGHTS,
  type PartGeometry,
  reticlePatternRect,
  sourceCenter,
  sourceRadius,
  waferPatternRect,
} from "./parts";

const scene = buildParts();
const IDS = Object.keys(PARTS) as PartId[];
const ROLES: FaceRole[] = [
  "body",
  "body-dim",
  "cut",
  "base",
  "glass",
  "water",
  "wafer",
];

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

function vertices(face: PartGeometry["faces"][number]): Vector3[] {
  const position = face.geometry.getAttribute("position");
  return Array.from({ length: position.count }, (_, i) =>
    new Vector3().fromBufferAttribute(position, i),
  );
}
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

  // 어두운 웨이퍼를 알아보게 하는 것은 둘레의 선이다(D-42 L3). 장비 단계에서는 `stage`의 모서리선이다.
  it.each([64, 32])(
    "분할 수 %i에서 stage의 모서리선이 웨이퍼 윗면의 둘레를 한 바퀴 덮는다",
    (segments) => {
      const stage = buildParts(segments).parts.find((p) => p.id === "stage");
      if (!stage) throw new Error("부품 stage가 없다");
      const position = stage.edges.getAttribute("position");
      const angles: number[] = [];
      for (let i = 0; i < position.count; i += 1) {
        const v = new Vector3().fromBufferAttribute(position, i);
        if (Math.abs(v.y - HEIGHTS.wafer) > 1e-4) continue;
        const radius = Math.hypot(v.x, v.z);
        if (Math.abs(radius - WAFER_DIAMETER_MM / 2000) > 0.0005) continue;
        angles.push((Math.atan2(v.z, v.x) * 180) / Math.PI);
      }
      expect(angles.length).toBeGreaterThan(0);
      angles.sort((a, b) => a - b);
      const gaps = angles.map((a, i) =>
        i === 0 ? a + 360 - (angles.at(-1) ?? a) : a - angles[i - 1],
      );
      expect(Math.max(...gaps)).toBeLessThanOrEqual(10);
    },
  );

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

  it("빛의 길은 이름 붙은 일곱 점이고 beamPath가 그 순서로 담는다", () => {
    const names = [
      "laser",
      "elbow",
      "fold",
      "reticle",
      "pupil",
      "nose",
      "wafer",
    ] as const;
    expect(Object.keys(beamPoints)).toEqual([...names]);
    expect(beamPath).toHaveLength(7);
    expect(beamPath).toEqual(names.map((name) => beamPoints[name]));
    expect(beamPoints.pupil).toEqual(apertureCenter);
  });

  it("빛의 길이 캐비닛에서 올라가 두 번 꺾여 웨이퍼까지 내려간다", () => {
    const { laser, elbow, fold, reticle, pupil, nose, wafer } = beamPoints;
    // 위로
    expect(elbow[0]).toBeCloseTo(laser[0], 9);
    expect(elbow[2]).toBeCloseTo(laser[2], 9);
    expect(elbow[1]).toBeGreaterThan(laser[1]);
    // 광축으로
    expect(fold[1]).toBeCloseTo(elbow[1], 9);
    expect(fold[2]).toBeCloseTo(elbow[2], 9);
    expect(elbow[0]).toBeLessThan(fold[0]);
    expect(fold[0]).toBe(0);
    expect(fold[2]).toBe(0);
    // 광축을 따라 아래로
    let above = fold[1];
    for (const at of [reticle, pupil, nose, wafer]) {
      expect(at[0]).toBe(0);
      expect(at[2]).toBe(0);
      expect(at[1]).toBeLessThan(above);
      above = at[1];
    }
  });

  it("레이저 캐비닛은 바닥에 서고 빛은 그 윗면에서 나온다", () => {
    const box = boxOf(part("laser").faces);
    expect(box.min.y).toBeLessThanOrEqual(0.002);
    const [x, y, z] = beamPoints.laser;
    expect(Math.abs(y - box.max.y)).toBeLessThanOrEqual(1e-6);
    expect(x).toBeGreaterThan(box.min.x);
    expect(x).toBeLessThan(box.max.x);
    expect(z).toBeGreaterThan(box.min.z);
    expect(z).toBeLessThan(box.max.z);
  });

  it("받침에는 레이저 밑의 장과 다리가 없다", () => {
    expect(boxOf(scene.support.faces).min.x).toBeGreaterThanOrEqual(-0.3);
  });

  it("빔 전달관은 캐비닛에서 조명계 벽까지 잇고 카메라 쪽이 잘려 있다", () => {
    const box = boxOf(part("tube").faces).expandByScalar(1e-6);
    expect(box.containsPoint(new Vector3(...beamPoints.laser))).toBe(true);
    expect(box.containsPoint(new Vector3(...beamPoints.elbow))).toBe(true);
    expect(box.max.x).toBeGreaterThanOrEqual(
      -PARTS.illuminator.size[0] / 2 - 1e-6,
    );
    const outer = faces("tube", "body");
    expect(outer.length).toBeGreaterThan(0);
    for (const at of outer.flatMap(vertices)) {
      expect(at.z).toBeLessThanOrEqual(beamPoints.laser[2] + 1e-6);
    }
  });

  it("빛을 아래로 꺾는 거울은 조명계 안의 fold에 있고 관의 굽이로 가지 않는다", () => {
    const fold = new Vector3(...beamPoints.fold);
    const near = faces("illuminator", "body")
      .flatMap(vertices)
      .filter((at) => at.distanceTo(fold) <= 0.07);
    expect(near.length).toBeGreaterThanOrEqual(8);
    const elbow = new Vector3(...beamPoints.elbow);
    for (const at of part("illuminator").faces.flatMap(vertices)) {
      expect(at.distanceTo(elbow)).toBeGreaterThan(0.1);
    }
  });

  it("렌즈의 유리 알과 겉의 띠가 경통 안에 있다", () => {
    const radius = PARTS.lens.radius ?? 0;
    const all = part("lens").faces.flatMap(vertices);
    const top = Math.max(...all.map((at) => at.y));
    expect(top).toBeLessThanOrEqual(HEIGHTS.lensTop + 1e-6);
    const inside = [
      ...faces("lens", "glass").flatMap(vertices),
      // 경통보다 바깥의 꼭짓점은 겉의 띠다.
      ...all.filter((at) => Math.hypot(at.x, at.z) > radius + 1e-4),
    ];
    expect(inside.length).toBeGreaterThan(0);
    for (const at of inside) {
      expect(at.y).toBeLessThanOrEqual(HEIGHTS.barrelTop + 1e-6);
    }
  });

  it("조명계의 유리와 광원 원판이 하우징의 벽 안쪽에 있다", () => {
    const [w, h, d] = PARTS.illuminator.size;
    const [, cy] = PARTS.illuminator.center;
    // 벽의 두께를 뺀 안쪽
    const wall = 0.018;
    const room = new Box3(
      new Vector3(-w / 2 + wall, cy - h / 2 + wall, -d / 2 + wall),
      new Vector3(w / 2 - wall, cy + h / 2 - wall, d / 2),
    );
    const glass = faces("illuminator", "glass").flatMap(vertices);
    expect(glass.length).toBeGreaterThan(0);
    for (const at of glass) expect(room.containsPoint(at)).toBe(true);
    expect(room.containsPoint(new Vector3(...sourceCenter))).toBe(true);
  });

  it("레티클 판이 스테이지의 틀 안에 있고 스테이지는 렌즈 위에 선다", () => {
    const rails = boxOf(faces("reticle", "body"));
    const carriage = boxOf(faces("reticle", "body-dim"));
    const plate = boxOf(faces("reticle", "glass"));
    expect(plate.min.x).toBeGreaterThan(rails.min.x);
    expect(plate.max.x).toBeLessThan(rails.max.x);
    expect(plate.min.z).toBeGreaterThan(rails.min.z);
    expect(plate.max.z).toBeLessThan(rails.max.z);
    expect(carriage.max.y).toBeLessThanOrEqual(plate.min.y + 1e-6);
    expect(boxOf(part("reticle").faces).min.y).toBeGreaterThanOrEqual(
      boxOf(part("lens").faces).max.y,
    );
  });

  it("받침의 기둥과 팔이 받치는 부품의 높이에 있다", () => {
    const illuminator = boxOf(part("illuminator").faces);
    expect(boxOf(scene.support.faces).max.y).toBeLessThanOrEqual(
      illuminator.max.y,
    );
    const reticle = boxOf(part("reticle").faces);
    const support = scene.support.faces.flatMap(vertices);
    // 팔의 앞 끝은 그 부품의 뒷면에 닿는다. 발(바닥)은 뺀다.
    for (const [name, end, low, high] of [
      [
        "illuminator",
        -PARTS.illuminator.size[2] / 2,
        illuminator.min.y,
        illuminator.max.y,
      ],
      ["reticle", -PARTS.reticle.size[2] / 2, reticle.min.y, reticle.max.y],
      ["lens", -(PARTS.lens.radius ?? 0), HEIGHTS.taperTop, HEIGHTS.barrelTop],
    ] as const) {
      const arm = support.filter(
        (at) => at.y > 0.1 && Math.abs(at.z - end) < 1e-6,
      );
      expect(arm.length, name).toBeGreaterThan(0);
      for (const at of arm) {
        expect(at.y, name).toBeGreaterThanOrEqual(low);
        expect(at.y, name).toBeLessThanOrEqual(high);
      }
    }
  });

  it("조리개의 자리는 곧은 경통 안이다", () => {
    expect(apertureCenter[1]).toBeGreaterThan(HEIGHTS.taperTop);
    expect(apertureCenter[1]).toBeLessThan(HEIGHTS.barrelTop);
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

// 잘린 면과 받침의 역할(D-42 L2). 잘린 면은 조명과 무관한 한 가지 색으로 칠한다.
describe("잘린 면과 받침", () => {
  const cutVertices = (built: PartGeometry) =>
    built.faces.filter((f) => f.role === "cut").flatMap(vertices);

  it("받침의 면은 모두 base이고 다른 부품에는 base가 없다", () => {
    expect(new Set(scene.support.faces.map((f) => f.role))).toEqual(
      new Set(["base"]),
    );
    for (const p of scene.parts) {
      expect(faces(p.id, "base"), p.id).toHaveLength(0);
    }
  });

  it.each([64, 32])(
    "분할 수 %i에서 경통, 조명계, 빔 전달관에 cut 면이 있다",
    (segments) => {
      const built = buildParts(segments);
      for (const id of ["lens", "illuminator", "tube"]) {
        const found = built.parts.find((p) => p.id === id);
        if (!found) throw new Error(`부품 ${id}이 없다`);
        expect(cutVertices(found).length, id).toBeGreaterThan(0);
      }
    },
  );

  it("조명계의 cut 면은 열린 앞면의 바로 앞에 놓이고 하우징의 폭을 덮는다", () => {
    const [w, h, d] = PARTS.illuminator.size;
    const [, cy] = PARTS.illuminator.center;
    const wall = 0.018;
    const all = cutVertices(part("illuminator"));
    const front = all.filter((at) => at.z > d / 2);
    for (const at of front) {
      expect(at.z).toBeLessThanOrEqual(d / 2 + 0.002);
    }
    expect(Math.min(...front.map((at) => at.x))).toBeCloseTo(-w / 2, 6);
    expect(Math.max(...front.map((at) => at.x))).toBeCloseTo(w / 2, 6);
    expect(Math.max(...front.map((at) => at.y))).toBeCloseTo(cy + h / 2, 6);
    // 앞면에 놓이지 않은 것은 앞 끝을 물린 바닥 틀의 끝면뿐이다.
    const rest = all.filter((at) => at.z <= d / 2);
    expect(rest.length).toBeGreaterThan(0);
    for (const at of rest) {
      expect(at.y).toBeLessThanOrEqual(cy - h / 2 + wall + 1e-6);
    }
  });

  it("빔 전달관의 cut 면은 자른 평면의 바로 앞에 있고 세로 구간, 굽이, 가로 구간에 모두 있다", () => {
    const plane = beamPoints.laser[2];
    const all = cutVertices(part("tube"));
    for (const at of all) {
      expect(at.z).toBeGreaterThan(plane);
      expect(at.z).toBeLessThanOrEqual(plane + 0.002);
    }
    const [x, y] = beamPoints.elbow;
    // 굽이 덮개의 반 변
    const half = 0.06;
    const rise = all.filter(
      (at) => Math.abs(at.x - x) < half && at.y < y - half - 1e-6,
    );
    const elbow = all.filter(
      (at) =>
        Math.abs(at.x - x) <= half + 1e-6 && Math.abs(at.y - y) <= half + 1e-6,
    );
    const level = all.filter(
      (at) => at.x > x + half + 1e-6 && Math.abs(at.y - y) < half,
    );
    expect(rise.length).toBeGreaterThan(0);
    expect(elbow.length).toBeGreaterThan(0);
    expect(level.length).toBeGreaterThan(0);
  });
});

// 잘린 면은 열린 쪽(카메라의 +z)을 보고 감겨야 한다. 반대로 감기면 앞면만 그리는 재질에서 사라진다.
describe("잘린 면의 방향", () => {
  it.each(["lens", "illuminator", "tube", "hood"] as const)(
    "%s의 cut 면은 모두 카메라 쪽(+z)을 본다",
    (id) => {
      let triangles = 0;
      for (const face of faces(id, "cut")) {
        const at = vertices(face);
        const index = face.geometry.getIndex();
        if (!index) throw new Error("index가 없다");
        for (let i = 0; i < index.count; i += 3) {
          const [a, b, c] = [0, 1, 2].map((k) => at[index.getX(i + k)]);
          const normal = b.clone().sub(a).cross(c.clone().sub(a));
          expect(normal.z).toBeGreaterThan(0);
          triangles += 1;
        }
      }
      expect(triangles).toBeGreaterThan(0);
    },
  );
});

// 웨이퍼 무늬의 위를 비운다(D-42 L5).
describe("띄운 후드와 끊긴 심선", () => {
  const ring = () =>
    part("hood").faces.filter((f) =>
      ["body", "body-dim", "cut"].includes(f.role),
    );

  it("후드 고리는 웨이퍼에서 3 cm 이상 뜨고 앞을 자른 면이 축을 지난다", () => {
    expect(boxOf(ring()).min.y).toBeGreaterThanOrEqual(HEIGHTS.wafer + 0.03);
    expect(boxOf(part("hood").faces).max.z).toBeCloseTo(0, 3);
  });

  it("물의 면은 고리의 바닥 위에만 있고 자른 평면을 채우지 않는다", () => {
    const water = faces("hood", "water");
    expect(water.length).toBeGreaterThan(0);
    expect(boxOf(water).min.y).toBeGreaterThanOrEqual(
      boxOf(ring()).min.y - 1e-6,
    );
    for (const face of water) {
      const at = vertices(face);
      const index = face.geometry.getIndex();
      if (!index) throw new Error("index가 없다");
      for (let i = 0; i < index.count; i += 3) {
        const triangle = [0, 1, 2].map((k) => at[index.getX(i + k)]);
        expect(triangle.some((v) => Math.abs(v.z) > 1e-6)).toBe(true);
      }
    }
  });

  it("후드의 모서리선은 웨이퍼 윗면까지 내려오고 무늬의 가운데를 가로지르지 않는다", () => {
    const position = part("hood").edges.getAttribute("position");
    const points = Array.from({ length: position.count }, (_, i) =>
      new Vector3().fromBufferAttribute(position, i),
    );
    const bottom = Math.min(...points.map((p) => p.y));
    expect(bottom).toBeLessThanOrEqual(HEIGHTS.wafer + 0.002);
    // 웨이퍼 위의 선에 축의 평면을 가로지르는 지름이 없다.
    for (let i = 0; i < points.length; i += 2) {
      const [a, b] = [points[i], points[i + 1]];
      if (a.y > HEIGHTS.wafer + 0.002 || b.y > HEIGHTS.wafer + 0.002) continue;
      expect(a.distanceTo(b)).toBeLessThan(0.05);
    }
  });

  it("후드의 잘린 면은 cut이다", () => {
    expect(faces("hood", "cut").length).toBeGreaterThan(0);
  });

  it("심선의 구간은 둘이고 레티클 무늬의 위에서 끊겨 판 아래에서 이어져 렌즈의 끝에서 끝난다", () => {
    const { laser, elbow, fold, pupil, nose } = beamPoints;
    const runs = coreRuns();
    expect(runs).toHaveLength(2);
    const [first, second] = runs;
    expect(first.slice(0, -1)).toEqual([laser, elbow, fold]);
    const stop = first[first.length - 1];
    expect([stop[0], stop[2]]).toEqual([0, 0]);
    expect(stop[1]).toBeGreaterThanOrEqual(HEIGHTS.plateTop + 0.05);
    expect(stop[1]).toBeLessThan(fold[1]);
    const start = second[0];
    expect([start[0], start[2]]).toEqual([0, 0]);
    expect(start[1]).toBeLessThanOrEqual(
      boxOf(part("reticle").faces).min.y + 1e-6,
    );
    expect(second.slice(1)).toEqual([pupil, nose]);
    // 렌즈의 끝 아래, 웨이퍼까지는 심선이 없다.
    for (const at of runs.flat()) {
      expect(at[1]).toBeGreaterThanOrEqual(HEIGHTS.nose);
    }
  });
});

describe("물의 몸통", () => {
  it("옆면이 열린 앞에서 보이게 안쪽을 본다", () => {
    let walls = 0;
    for (const face of faces("hood", "water")) {
      const at = vertices(face);
      const index = face.geometry.getIndex();
      if (!index) throw new Error("index가 없다");
      for (let i = 0; i < index.count; i += 3) {
        const [a, b, c] = [0, 1, 2].map((k) => at[index.getX(i + k)]);
        const normal = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
        // 윗면은 뺀다.
        if (Math.abs(normal.y) > 0.5) continue;
        expect(normal.z).toBeGreaterThanOrEqual(0);
        walls += 1;
      }
    }
    expect(walls).toBeGreaterThan(0);
  });
});

describe("레티클 스테이지와 렌즈 사이", () => {
  it("1 cm 이상 떠 있어 얹힌 것으로 읽히지 않는다", () => {
    const gap =
      boxOf(part("reticle").faces).min.y - boxOf(part("lens").faces).max.y;
    expect(gap).toBeGreaterThanOrEqual(0.01);
  });
});
