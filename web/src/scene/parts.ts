// 장비 부품의 절차적 형상(D-28, D-30, SCN-01). 모든 형상은 three의 기본 도형(상자, 원통, 고리, 원판,
// 구, 사각형)으로 여기에서 만든다. 외부 모델과 텍스처가 없고, 특정 제조사의 외형, 색 배합, 상표를 옮기지
// 않는다(docs/SCENE-ASSETS.md). 색은 모르고 면마다 역할 이름만 준다. React와 document를 쓰지 않는다.
//
// 좌표는 장비 단계의 것이다(1 = 1 m, x는 오른쪽, y는 위, z는 앞). 광축은 x = 0, z = 0의 세로선이다.
// 컷어웨이는 카메라 쪽(+z)을 열어 둔다. 원통의 각 θ는 three의 것이라 x = r sin θ, z = r cos θ이고
// θ = 0이 앞이다.

import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CylinderGeometry,
  EdgesGeometry,
  Float32BufferAttribute,
  RingGeometry,
  SphereGeometry,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import {
  PARTS,
  type PartId,
  RETICLE_PATTERN_SIDE_MM,
  RETICLE_SIDE_MM,
  WAFER_DIAMETER_MM,
  WAFER_PATTERN_SIDE_MM,
} from "./dimensions";

export type FaceRole = "body" | "body-dim" | "glass" | "water" | "wafer";

export interface Face {
  geometry: BufferGeometry;
  role: FaceRole;
}

export interface PartGeometry {
  /** 여섯 부품, 빔 전달관, 부품을 받치는 뼈대 */
  id: PartId | "tube" | "support";
  faces: Face[];
  /** 모서리선. 점 둘이 선분 하나다. */
  edges: BufferGeometry;
  /** 라벨의 지시선이 닿는 점. 부품 여섯에만 있다. */
  labelAnchor?: Point3;
}

export interface SceneParts {
  parts: PartGeometry[];
  /** 부품이 공중에 뜨지 않게 받치는 기둥과 다리. 부품이 아니라 라벨도 정거장도 없다. */
  support: PartGeometry;
}

export type Point3 = [number, number, number];

export interface PatternRect {
  center: Point3;
  side: number;
}

const metres = (mm: number) => mm / 1000;
const radians = (deg: number) => (deg * Math.PI) / 180;

/** 원통의 기본 분할 수. 화질 단계가 줄인다. */
export const SEGMENTS = 64;
/** 모서리선을 긋는 면 사이의 각(도). 둥근 면의 분할선은 긋지 않는다. */
const EDGE_ANGLE_DEG = 30;
/** 앞을 연 원통의 벽이 덮는 각. 열린 각 160도를 뺀 나머지다. */
const BARREL: Arc = { start: radians(80), length: radians(200) };
/** 뒤쪽 절반 */
const BACK: Arc = { start: radians(90), length: radians(180) };
const FULL: Arc = { start: 0, length: 2 * Math.PI };

// 높이. 아래에서 위로 쌓는다.
const WAFER_TOP = 0.18;
const HOOD_Y = { bottom: 0.19, top: 0.245 };
/** 경통의 끝. 후드와 사이를 띄워 위에서 내려다봐도 후드와 물이 보인다. */
const NOSE_Y = 0.29;
/** 물의 윗면. 끝 렌즈 알의 아랫면에 닿는다. */
const WATER_TOP = 0.282;
const TAPER_TOP = 0.47;
const BARREL_TOP = 0.91;
const LENS_TOP = 0.955;
const PLATE_TOP = 1.015;
/** 빛이 꺾이는 높이. 레이저의 출구와 같다. */
const BEAM_HEIGHT = 1.365;

const LENS_RADIUS = PARTS.lens.radius ?? 0.24;
const NOSE_RADIUS = 0.075;
const HOOD_RADIUS = PARTS.hood.radius ?? 0.1;
const WATER_RADIUS = 0.058;
const WAFER_RADIUS = metres(WAFER_DIAMETER_MM) / 2;
const PLATE = metres(RETICLE_SIDE_MM);
const TUBE_RADIUS = 0.04;

const [LASER_X, LASER_Y, LASER_Z] = PARTS.laser.center;
const [LASER_W, LASER_H, LASER_D] = PARTS.laser.size;
const LASER_OUT: Point3 = [LASER_X + LASER_W / 2, BEAM_HEIGHT, LASER_Z];

/** 퓨필(조리개 고리)의 자리. 고리는 NA를 따라 빔이 그린다. */
export const apertureCenter: Point3 = [0, 0.625, 0];
/** 조리개가 가장 클 때의 반지름 */
export const apertureMaxRadius = 0.17;
/** 조리개 날이 닿는 경통의 안쪽 반지름과, 경통처럼 앞을 연 각 */
export const barrelInnerRadius = LENS_RADIUS - 0.018;
export const barrelArc: Readonly<Arc> = BARREL;
/** 광원 원판의 자리 */
export const sourceCenter: Point3 = [0, 1.325, 0];
export const sourceRadius = 0.085;
export const reticlePatternRect: PatternRect = {
  center: [0, PLATE_TOP + 0.001, 0],
  side: metres(RETICLE_PATTERN_SIDE_MM),
};
export const waferPatternRect: PatternRect = {
  center: [0, WAFER_TOP + 0.001, 0],
  side: metres(WAFER_PATTERN_SIDE_MM),
};
/** 빛의 길의 꼭짓점: 레이저, 조명계의 꺾임, 레티클, 퓨필, 후드, 웨이퍼 */
export const beamPath: readonly Point3[] = [
  LASER_OUT,
  [0, BEAM_HEIGHT, 0],
  [0, PLATE_TOP, 0],
  apertureCenter,
  [0, NOSE_Y, 0],
  [0, WAFER_TOP, 0],
];

interface Arc {
  start: number;
  length: number;
}

function box(size: Point3, at: Point3): BufferGeometry {
  return new BoxGeometry(...size).translate(...at);
}

/** 원통 벽. `flip`이면 안쪽을 보는 면이다. */
function shell(
  topRadius: number,
  bottomRadius: number,
  bottom: number,
  top: number,
  arc: Arc,
  segments: number,
  flip = false,
): BufferGeometry {
  const geometry = new CylinderGeometry(
    topRadius,
    bottomRadius,
    top - bottom,
    segments,
    1,
    true,
    arc.start,
    arc.length,
  ).translate(0, (bottom + top) / 2, 0);
  return flip ? inward(geometry) : geometry;
}

/** 면의 앞뒤를 뒤집는다. */
function inward(geometry: BufferGeometry): BufferGeometry {
  const index = geometry.getIndex();
  if (index) {
    for (let i = 0; i < index.count; i += 3) {
      const a = index.getX(i);
      index.setX(i, index.getX(i + 2));
      index.setX(i + 2, a);
    }
  }
  const normal = geometry.getAttribute("normal");
  for (let i = 0; i < normal.count; i += 1) {
    normal.setXYZ(i, -normal.getX(i), -normal.getY(i), -normal.getZ(i));
  }
  return geometry;
}

/** 높이 `y`의 납작한 고리(부채꼴). 위를 본다. */
function annulus(
  inner: number,
  outer: number,
  y: number,
  arc: Arc,
  segments: number,
): BufferGeometry {
  // RingGeometry의 각은 +x에서 재고, x축으로 -90도 돌리면 원통의 θ - 90도와 같다.
  return new RingGeometry(
    inner,
    outer,
    segments,
    1,
    arc.start - Math.PI / 2,
    arc.length,
  )
    .rotateX(-Math.PI / 2)
    .translate(0, y, 0);
}

/** 네 점의 사각형. 보는 쪽에서 반시계 순서로 준다. */
function quad(a: Point3, b: Point3, c: Point3, d: Point3): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute(
    "position",
    new Float32BufferAttribute([...a, ...b, ...c, ...d], 3),
  );
  geometry.setAttribute(
    "uv",
    new Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2),
  );
  geometry.setIndex(
    new BufferAttribute(new Uint16Array([0, 1, 2, 0, 2, 3]), 1),
  );
  geometry.computeVertexNormals();
  return geometry;
}

/** 원통 벽을 자른 두 면. 벽의 두께가 보인다. */
function cuts(
  top: { y: number; inner: number; outer: number },
  bottom: { y: number; inner: number; outer: number },
  arc: Arc,
): BufferGeometry[] {
  const at = (theta: number, r: number, y: number): Point3 => [
    r * Math.sin(theta),
    y,
    r * Math.cos(theta),
  ];
  const face = (theta: number) => [
    at(theta, bottom.inner, bottom.y),
    at(theta, bottom.outer, bottom.y),
    at(theta, top.outer, top.y),
    at(theta, top.inner, top.y),
  ];
  const [a, b, c, d] = face(arc.start);
  const [e, f, g, h] = face(arc.start + arc.length);
  // 열린 쪽을 본다. 두 면은 도는 방향이 서로 반대다.
  return [quad(b, a, d, c), quad(e, f, g, h)];
}

/** 볼록 렌즈 알. 구를 납작하게 눌렀다. */
function element(
  radius: number,
  thickness: number,
  y: number,
  segments: number,
): BufferGeometry {
  return new SphereGeometry(radius, segments, Math.max(8, segments / 4))
    .scale(1, thickness / (2 * radius), 1)
    .translate(0, y, 0);
}

/** 높이 `y`의 원을 선분으로 */
function circle(
  radius: number,
  y: number,
  arc: Arc,
  segments: number,
): BufferGeometry {
  const points: number[] = [];
  for (let i = 0; i < segments; i += 1) {
    for (const k of [i, i + 1]) {
      const theta = arc.start + (arc.length * k) / segments;
      points.push(radius * Math.sin(theta), y, radius * Math.cos(theta));
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(points, 3));
  return geometry;
}

/** 여럿을 하나로 합치고 재료를 버린다. */
function merge(geometries: BufferGeometry[]): BufferGeometry {
  if (geometries.length === 1) return geometries[0];
  const merged = mergeGeometries(geometries);
  if (!merged) throw new Error("geometry를 합치지 못했다");
  for (const g of geometries) g.dispose();
  return merged;
}

/**
 * 부품 하나. `body`, `body-dim`, `wafer`는 역할마다 하나로 합치고, `glass`와 `water`는 하나씩 둔다(렌즈
 * 알을 따로 센다). 모서리선은 유리와 물을 뺀 면에서 뽑고, `lines`(렌즈 알의 테두리)를 더한다.
 */
function assemble(
  id: PartGeometry["id"],
  solids: Partial<Record<"body" | "body-dim" | "wafer", BufferGeometry[]>>,
  clear: Face[] = [],
  lines: BufferGeometry[] = [],
): PartGeometry {
  const faces: Face[] = [];
  for (const role of ["body", "body-dim", "wafer"] as const) {
    const geometries = solids[role];
    if (geometries?.length) faces.push({ role, geometry: merge(geometries) });
  }
  const edges = merge([
    ...faces.map((f) => new EdgesGeometry(f.geometry, EDGE_ANGLE_DEG)),
    ...lines,
  ]);
  return { id, faces: [...faces, ...clear], edges };
}

function laser(segments: number): PartGeometry {
  const front = LASER_Z + LASER_D / 2;
  // 앞면의 방열 홈
  const slats = [-2, -1, 0, 1, 2].map((i) =>
    box(
      [LASER_W * 0.72, 0.016, 0.012],
      [LASER_X - LASER_W * 0.04, LASER_Y + i * 0.038, front + 0.006],
    ),
  );
  // 빛이 나가는 목
  const port = new CylinderGeometry(0.058, 0.058, 0.03, segments / 2)
    .rotateZ(-Math.PI / 2)
    .translate(LASER_OUT[0] + 0.015, LASER_OUT[1], LASER_OUT[2]);
  return assemble("laser", {
    body: [box([LASER_W, LASER_H, LASER_D], [LASER_X, LASER_Y, LASER_Z]), port],
    "body-dim": slats,
  });
}

/** 레이저에서 조명계의 왼쪽 벽까지. 앞을 잘라 안의 빛이 보인다. */
function tube(segments: number): PartGeometry {
  const [illuminatorW] = PARTS.illuminator.size;
  const [x0, y, z0] = [LASER_OUT[0] + 0.03, LASER_OUT[1], LASER_OUT[2]];
  // 레이저의 출구에서 꺾임점을 향하는 직선이 왼쪽 벽과 만나는 곳
  const x1 = -illuminatorW / 2;
  const slope = -LASER_Z / -LASER_OUT[0];
  const z1 = z0 + (x1 - LASER_OUT[0]) * slope;
  const length = Math.hypot(x1 - x0, z1 - z0);
  const angle = Math.atan2(z1 - z0, x1 - x0);
  const lay = (g: BufferGeometry) =>
    g
      .rotateZ(-Math.PI / 2)
      .rotateY(-angle)
      .translate((x0 + x1) / 2, y, (z0 + z1) / 2);
  const half = (radius: number, flip: boolean) =>
    lay(
      shell(radius, radius, -length / 2, length / 2, BACK, segments / 2, flip),
    );
  // 양끝의 이음 고리
  const flange = (at: number) =>
    lay(
      new CylinderGeometry(
        TUBE_RADIUS * 1.35,
        TUBE_RADIUS * 1.35,
        0.022,
        segments / 2,
        1,
        true,
        BACK.start,
        BACK.length,
      ).translate(0, at, 0),
    );
  return assemble("tube", {
    body: [
      half(TUBE_RADIUS, false),
      flange(-length / 2 + 0.011),
      flange(length / 2 - 0.011),
    ],
    "body-dim": [half(TUBE_RADIUS * 0.88, true)],
  });
}

function illuminator(segments: number): PartGeometry {
  const [, cy] = PARTS.illuminator.center;
  const [w, h, d] = PARTS.illuminator.size;
  const t = 0.018;
  const bottom = cy - h / 2;
  const top = cy + h / 2;
  // 아래는 빛이 나가도록 가운데를 비운 틀이다.
  const hole = 0.24;
  const side = (w - hole) / 2;
  const walls = [
    box([w, t, d], [0, top - t / 2, 0]),
    box([w, h - 2 * t, t], [0, cy, -d / 2 + t / 2]),
    box([t, h - 2 * t, d - t], [-w / 2 + t / 2, cy, t / 2]),
    box([t, h - 2 * t, d - t], [w / 2 - t / 2, cy, t / 2]),
    box([side, t, d - t], [-(hole + side) / 2, bottom + t / 2, t / 2]),
    box([side, t, d - t], [(hole + side) / 2, bottom + t / 2, t / 2]),
    box([hole, t, side - t], [0, bottom + t / 2, -(hole + side - t) / 2]),
  ];
  // 안쪽 벽
  const [iw, ih, back] = [
    w / 2 - t - 0.001,
    top - t - 0.001,
    -d / 2 + t + 0.001,
  ];
  const floor = bottom + t + 0.001;
  const front = d / 2 - 0.002;
  const liners = [
    quad(
      [-iw, floor, back],
      [iw, floor, back],
      [iw, ih, back],
      [-iw, ih, back],
    ),
    quad(
      [-iw, floor, front],
      [-iw, floor, back],
      [-iw, ih, back],
      [-iw, ih, front],
    ),
    quad(
      [iw, floor, back],
      [iw, floor, front],
      [iw, ih, front],
      [iw, ih, back],
    ),
  ];
  // 빛을 아래로 꺾는 거울
  const mirror = new BoxGeometry(0.1, 0.008, 0.09)
    .rotateZ(-Math.PI / 4)
    .translate(...beamPath[1]);
  // 광원 원판을 잡는 고리
  const [, sy] = sourceCenter;
  const holder = annulus(
    sourceRadius,
    sourceRadius + 0.02,
    sy - 0.002,
    FULL,
    segments,
  );
  const lenses = [
    { y: 1.263, r: 0.095 },
    { y: 1.195, r: 0.11 },
  ];
  return assemble(
    "illuminator",
    { body: [...walls, mirror, holder], "body-dim": liners },
    lenses.map(({ y, r }) => ({
      role: "glass" as const,
      geometry: element(r, 0.036, y, segments),
    })),
    lenses.map(({ y, r }) => circle(r, y, FULL, segments)),
  );
}

function reticle(): PartGeometry {
  const [w, , d] = PARTS.reticle.size;
  const railW = 0.066;
  // 뒤와 양옆만 있는 틀. 앞은 열려 있다.
  const rails = [
    box([railW, 0.045, d], [-(w - railW) / 2, 0.975, 0]),
    box([railW, 0.045, d], [(w - railW) / 2, 0.975, 0]),
    box([w - 2 * railW, 0.045, 0.08], [0, 0.975, -d / 2 + 0.04]),
  ];
  // 판을 잡는 받침. 판의 윗면보다 낮아 판을 가리지 않는다.
  const rim = 0.026;
  const outer = PLATE + 2 * rim;
  const arm = (w - 2 * railW - outer) / 2;
  const carriage = [
    box([rim, 0.014, outer], [-(PLATE + rim) / 2, 0.996, 0]),
    box([rim, 0.014, outer], [(PLATE + rim) / 2, 0.996, 0]),
    box([PLATE, 0.014, rim], [0, 0.996, -(PLATE + rim) / 2]),
    box([PLATE, 0.014, rim], [0, 0.996, (PLATE + rim) / 2]),
    box([arm, 0.012, 0.03], [-(outer + arm) / 2, 0.993, 0]),
    box([arm, 0.012, 0.03], [(outer + arm) / 2, 0.993, 0]),
  ];
  const plate = box([PLATE, 0.014, PLATE], [0, PLATE_TOP - 0.007, 0]);
  return assemble(
    "reticle",
    { body: rails, "body-dim": carriage },
    [{ role: "glass", geometry: plate }],
    [new EdgesGeometry(plate, EDGE_ANGLE_DEG)],
  );
}

/** 렌즈 알 일곱의 [높이, 반지름, 두께]. 가운데(0.625)는 조리개의 자리다. */
const LENS_ELEMENTS: readonly [number, number, number][] = [
  [0.868, 0.165, 0.036],
  [0.793, 0.2, 0.05],
  [0.718, 0.18, 0.034],
  [0.545, 0.195, 0.048],
  [0.473, 0.17, 0.036],
  [0.4, 0.12, 0.046],
  [0.3, 0.062, 0.044],
];

function lens(segments: number): PartGeometry {
  const R = LENS_RADIUS;
  const wall = 0.016;
  const nose = NOSE_Y;
  const collar = R * 0.84;
  const body = [
    // 곧은 경통과 아래의 좁아지는 끝
    shell(R, R, TAPER_TOP, BARREL_TOP, BARREL, segments),
    shell(R, NOSE_RADIUS, nose, TAPER_TOP, BARREL, segments),
    // 위의 목과 턱
    annulus(collar, R, BARREL_TOP, BARREL, segments),
    shell(collar, collar, BARREL_TOP, LENS_TOP, BARREL, segments),
    annulus(collar - wall, collar, LENS_TOP, BARREL, segments),
    // 겉의 띠
    ...[0.5, 0.775, 0.87].flatMap((y) => [
      shell(R + 0.008, R + 0.008, y, y + 0.022, BARREL, segments),
      annulus(R, R + 0.008, y + 0.022, BARREL, segments),
    ]),
    // 잘린 면
    ...cuts(
      { y: BARREL_TOP, inner: R - wall, outer: R },
      { y: TAPER_TOP, inner: R - wall, outer: R },
      BARREL,
    ),
    ...cuts(
      { y: TAPER_TOP, inner: R - wall, outer: R },
      { y: nose, inner: NOSE_RADIUS - wall, outer: NOSE_RADIUS },
      BARREL,
    ),
    ...cuts(
      { y: LENS_TOP, inner: collar - wall, outer: collar },
      { y: BARREL_TOP, inner: collar - wall, outer: collar },
      BARREL,
    ),
    // 렌즈 알을 잡는 테
    ...LENS_ELEMENTS.map(([y, r]) =>
      annulus(r, r + 0.012, y, BARREL, segments),
    ),
  ];
  const inner = [
    shell(R - wall, R - wall, TAPER_TOP, BARREL_TOP, BARREL, segments, true),
    shell(
      R - wall,
      NOSE_RADIUS - wall,
      nose,
      TAPER_TOP,
      BARREL,
      segments,
      true,
    ),
    shell(
      collar - wall,
      collar - wall,
      BARREL_TOP,
      LENS_TOP,
      BARREL,
      segments,
      true,
    ),
  ];
  return assemble(
    "lens",
    { body, "body-dim": inner },
    LENS_ELEMENTS.map(([y, r, thickness]) => ({
      role: "glass" as const,
      geometry: element(r, thickness, y, segments),
    })),
    LENS_ELEMENTS.map(([y, r]) => circle(r, y, FULL, segments)),
  );
}

function hood(segments: number): PartGeometry {
  const { bottom, top } = HOOD_Y;
  const outer = HOOD_RADIUS;
  const inner = WATER_RADIUS + 0.004;
  const step = outer * 0.8;
  const mid = bottom + (top - bottom) * 0.55;
  const half = segments / 2;
  // 뒤쪽 절반만 남긴다. 축을 지나는 단면이 보인다. 넓은 테와 그 위의 목, 두 단이다.
  const body = [
    shell(outer, outer, bottom, mid, BACK, half),
    annulus(step, outer, mid, BACK, half),
    shell(step, step, mid, top, BACK, half),
    annulus(inner, step, top, BACK, half),
    ...cuts({ y: mid, inner, outer }, { y: bottom, inner, outer }, BACK),
    ...cuts(
      { y: top, inner, outer: step },
      { y: mid, inner, outer: step },
      BACK,
    ),
  ];
  const liner = [shell(inner, inner, bottom, top, BACK, half, true)];
  // 물: 웨이퍼와 끝 렌즈 사이. 잘린 면은 축의 평면이다.
  const r = WATER_RADIUS;
  const water = merge([
    shell(r, r, WAFER_TOP + 0.001, WATER_TOP, BACK, half),
    annulus(0.001, r, WATER_TOP, BACK, half),
    quad(
      [-r, WAFER_TOP + 0.001, 0],
      [r, WAFER_TOP + 0.001, 0],
      [r, WATER_TOP, 0],
      [-r, WATER_TOP, 0],
    ),
  ]);
  return assemble(
    "hood",
    { body, "body-dim": liner },
    [{ role: "water", geometry: water }],
    [new EdgesGeometry(water, EDGE_ANGLE_DEG)],
  );
}

function stage(segments: number): PartGeometry {
  const [w, , d] = PARTS.stage.size;
  // 바닥의 레일 둘
  const rails = [-0.165, 0.165].map((x) => box([0.08, 0.05, d], [x, 0.025, 0]));
  const block = box([w * 0.9, 0.075, d * 0.82], [0, 0.0875, 0]);
  const disc = (radius: number, y0: number, y1: number) =>
    new CylinderGeometry(radius, radius, y1 - y0, segments * 2).translate(
      0,
      (y0 + y1) / 2,
      0,
    );
  const chuck = disc(WAFER_RADIUS + 0.018, 0.125, 0.166);
  // 위치를 재는 거울 막대 둘
  const mirrors = [
    box([w * 0.9, 0.022, 0.016], [0, 0.136, -d * 0.41 + 0.008]),
    box([0.016, 0.022, d * 0.82 - 0.032], [-w * 0.45 + 0.008, 0.136, 0]),
  ];
  return assemble("stage", {
    body: [block, ...mirrors],
    "body-dim": [...rails, chuck],
    wafer: [disc(WAFER_RADIUS, 0.166, WAFER_TOP)],
  });
}

/** 뒤의 기둥과 부품마다의 받침, 레이저의 다리. 빛과 열린 면을 가리지 않는 뒤쪽에 둔다. */
function support(): PartGeometry {
  const z = -0.34;
  const columnTop = 1.26;
  const column = box([0.16, columnTop, 0.08], [0, columnTop / 2, z]);
  const arm = (y: number, to: number, width: number) =>
    box([width, 0.045, to - (z + 0.04)], [0, y, (to + z + 0.04) / 2]);
  const foot = box([0.36, 0.035, 0.2], [0, 0.0175, z]);
  // 레이저를 받치는 바닥의 장과 다리 둘
  const under = LASER_Y - LASER_H / 2;
  const cabinet = 0.5;
  const base = box([0.4, cabinet, 0.26], [LASER_X, cabinet / 2, LASER_Z]);
  const posts = [-0.14, 0.14].map((dx) =>
    box(
      [0.04, under - cabinet, 0.04],
      [LASER_X + dx, (under + cabinet) / 2, LASER_Z],
    ),
  );
  const seams = [0.17, 0.33].map((y) =>
    box([0.34, 0.01, 0.008], [LASER_X, y, LASER_Z + 0.134]),
  );
  return assemble("support", {
    "body-dim": [
      column,
      foot,
      arm(1.19, -PARTS.illuminator.size[2] / 2, 0.12),
      arm(0.975, -PARTS.reticle.size[2] / 2, 0.12),
      arm(0.7, -LENS_RADIUS, 0.12),
      base,
      ...posts,
      ...seams,
    ],
  });
}

/**
 * 지시선이 닿는 점. 부품의 겉에서 처음 시점의 카메라에 보이고, 윤곽선에서 안쪽이라 그 자리를 누르면
 * 그 부품이 잡힌다.
 */
export const labelAnchors: Readonly<Record<PartId, Point3>> = {
  laser: [LASER_X - LASER_W / 2, LASER_Y, LASER_Z + LASER_D / 2],
  illuminator: [
    PARTS.illuminator.size[0] / 2,
    PARTS.illuminator.center[1],
    PARTS.illuminator.size[2] / 4,
  ],
  reticle: [PARTS.reticle.size[0] / 2, 0.975, PARTS.reticle.size[2] / 4],
  lens: [LENS_RADIUS * 0.85, PARTS.lens.center[1], 0],
  hood: [HOOD_RADIUS * 0.7, HOOD_Y.bottom + 0.02, 0],
  stage: [PARTS.stage.size[0] * 0.45, 0.09, PARTS.stage.size[2] / 4],
};

/** 장비의 형상을 만든다. 만든 geometry는 부른 쪽이 dispose한다. */
export function buildParts(segments: number = SEGMENTS): SceneParts {
  const parts = [
    laser(segments),
    tube(segments),
    illuminator(segments),
    reticle(),
    lens(segments),
    hood(segments),
    stage(segments),
  ].map((part) =>
    part.id === "tube" || part.id === "support"
      ? part
      : { ...part, labelAnchor: labelAnchors[part.id] },
  );
  return { parts, support: support() };
}
