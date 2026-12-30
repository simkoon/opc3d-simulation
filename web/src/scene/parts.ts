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
  CORE_GAP_RETICLE_M,
  PARTS,
  type PartId,
  RETICLE_PATTERN_SIDE_MM,
  RETICLE_SIDE_MM,
  WAFER_DIAMETER_MM,
  WAFER_PATTERN_SIDE_MM,
} from "./dimensions";

/**
 * `cut`은 잘라 낸 벽의 단면이고 조명 없는 한 가지 밝은 색이다. `base`는 받침과 바닥의 가장 어두운 색이다
 * (D-42 L2).
 */
export type FaceRole =
  "body" | "body-dim" | "cut" | "base" | "glass" | "water" | "wafer";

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
  /** 부품이 공중에 뜨지 않게 받치는 기둥과 팔. 부품이 아니라 라벨도 정거장도 없다. */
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

/**
 * 높이(m). 아래에서 위로 쌓는다. 부품의 안쪽 자리(렌즈 알, 띠, 조명계의 유리, 레일, 받침의 팔)는 모두
 * 이 값과 `PARTS`에서 얻는다. 곧은 경통, 레티클과 조명계 사이, 조명계의 높이는 치수를 말하지 않는 개념
 * 형상이라 기본 시점에서 웨이퍼가 크게 보이도록 짧게 잡았다(D-42 L6).
 */
export const HEIGHTS = {
  /** 웨이퍼의 윗면 */
  wafer: 0.18,
  /** 경통의 끝. 후드와 사이를 띄워 위에서 내려다봐도 후드와 물이 보인다. */
  nose: 0.29,
  /** 좁아지는 끝과 곧은 경통이 만나는 곳 */
  taperTop: 0.47,
  /** 곧은 경통의 꼭대기 */
  barrelTop: 0.73,
  /** 경통의 목의 꼭대기 */
  lensTop: 0.77,
  /** 레티클 판의 윗면. 스테이지의 레일이 경통의 목에서 1 cm 남짓 뜬다. */
  plateTop: 0.845,
  /** 빛이 꺾이는 높이. 관의 굽이와 조명계 안의 접는 거울이 이 높이에 있다. */
  beam: 1.045,
};

/**
 * 후드 고리의 높이. 웨이퍼 윗면에서 5.5 cm 띄운다. 고리의 안쪽 반지름, 물의 반지름과 함께 정한 값이고,
 * 기본 시점과 웨이퍼 스테이지 정거장의 시선이 고리 밑과 안으로 무늬의 가운데와 두 축에 닿는다
 * (composition.test.ts).
 */
const HOOD_Y = { bottom: 0.235, top: 0.275 };
/** 물의 윗면. 끝 렌즈 알의 아랫면에 닿는다. */
const WATER_TOP = 0.282;
/** 곧은 경통 안의 자리. 0이 아래 끝, 1이 위 끝이다. */
const inBarrel = (f: number) =>
  HEIGHTS.taperTop + f * (HEIGHTS.barrelTop - HEIGHTS.taperTop);
/** 좁아지는 끝 안의 자리. 0이 경통의 끝, 1이 곧은 경통의 아래 끝이다. */
const inTaper = (f: number) =>
  HEIGHTS.nose + f * (HEIGHTS.taperTop - HEIGHTS.nose);
/** 레티클 스테이지의 레일의 중심 높이 */
const RAIL_Y = HEIGHTS.plateTop - 0.04;

const LENS_RADIUS = PARTS.lens.radius ?? 0.24;
const NOSE_RADIUS = 0.075;
const HOOD_RADIUS = PARTS.hood.radius ?? 0.1;
const WATER_RADIUS = 0.045;
/** 고리의 안쪽 반지름. 물보다 넓고, 그 사이는 꼭대기의 평판이 덮는다. */
const HOOD_BORE = 0.09;
const WAFER_RADIUS = metres(WAFER_DIAMETER_MM) / 2;
const PLATE = metres(RETICLE_SIDE_MM);
const PLATE_THICKNESS = 0.014;
const TUBE_RADIUS = 0.04;
/** 관의 안쪽 반지름. 잘린 벽이 기본 시점에서 4px 남짓으로 보이는 두께(12 mm)를 남긴다. */
const TUBE_INNER = TUBE_RADIUS * 0.7;
/** 관의 굽이를 덮는 판의 두께 */
const COVER_THICKNESS = 0.012;
/** 잘린 면을 밑의 면과 모서리선에서 카메라 쪽으로 띄우는 거리. 깜빡이지 않는다. */
const CUT_LIFT = 0.0007;
/** 관의 굽이를 덮는 상자의 반 변 */
const ELBOW_HALF = 0.06;

const [LASER_X, LASER_Y, LASER_Z] = PARTS.laser.center;
const [LASER_W, LASER_H, LASER_D] = PARTS.laser.size;
/** 캐비닛 윗면의 빛이 나가는 곳. z는 광축과 같아 빛의 길이 한 평면에 남는다. */
const LASER_OUT: Point3 = [LASER_X, LASER_Y + LASER_H / 2, 0];
const [, ILLUMINATOR_Y] = PARTS.illuminator.center;
const [, ILLUMINATOR_H] = PARTS.illuminator.size;
/** 조명계 안의 자리. 중심에서 높이의 몇 배만큼 위인지로 적는다. */
const inIlluminator = (f: number) => ILLUMINATOR_Y + f * ILLUMINATOR_H;

/** 퓨필(조리개 고리)의 자리. 고리는 NA를 따라 빔이 그린다. */
export const apertureCenter: Point3 = [0, inBarrel(0.38), 0];
/** 조리개가 가장 클 때의 반지름 */
export const apertureMaxRadius = 0.17;
/** 조리개 날이 닿는 경통의 안쪽 반지름과, 경통처럼 앞을 연 각 */
export const barrelInnerRadius = LENS_RADIUS - 0.018;
export const barrelArc: Readonly<Arc> = BARREL;
/** 광원 원판의 자리 */
// 접는 거울의 아래, 렌즈 알 둘의 위다.
export const sourceCenter: Point3 = [0, inIlluminator(-0.025), 0];
export const sourceRadius = 0.085;
export const reticlePatternRect: PatternRect = {
  center: [0, HEIGHTS.plateTop + 0.001, 0],
  side: metres(RETICLE_PATTERN_SIDE_MM),
};
export const waferPatternRect: PatternRect = {
  center: [0, HEIGHTS.wafer + 0.001, 0],
  side: metres(WAFER_PATTERN_SIDE_MM),
};
/**
 * 빛의 길의 이름 붙은 점. 캐비닛에서 올라가 관의 굽이(`elbow`)에서 꺾이고, 조명계 안의 거울(`fold`)에서
 * 다시 꺾여 광축을 따라 내려간다. 쓰는 쪽은 배열의 순번이 아니라 이름으로 읽는다.
 */
export const beamPoints = {
  laser: LASER_OUT,
  elbow: [LASER_OUT[0], HEIGHTS.beam, LASER_OUT[2]],
  fold: [0, HEIGHTS.beam, 0],
  reticle: [0, HEIGHTS.plateTop, 0],
  pupil: apertureCenter,
  nose: [0, HEIGHTS.nose, 0],
  wafer: [0, HEIGHTS.wafer, 0],
} satisfies Record<string, Point3>;
/** 빛의 길의 꼭짓점을 빛의 순서로 */
export const beamPath: readonly Point3[] = Object.values(beamPoints);

/**
 * 심선을 그리는 구간. 레티클 무늬의 바로 위에서 끊어 판 아래(렌즈의 꼭대기)에서 다시 잇고, 렌즈의 끝에서
 * 끝낸다. 웨이퍼 무늬의 위에는 심선이 없다(D-42 L5). 원뿔은 끊지 않아 빛의 부피는 웨이퍼까지 이어진다.
 */
export function coreRuns(): readonly (readonly Point3[])[] {
  const { laser, elbow, fold, reticle, pupil, nose } = beamPoints;
  return [
    [laser, elbow, fold, [0, reticle[1] + CORE_GAP_RETICLE_M, 0]],
    [[0, HEIGHTS.lensTop, 0], pupil, nose],
  ];
}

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

/** z 평면에 놓여 앞(+z)을 보는 직사각형 */
function facing(
  [x0, x1]: [number, number],
  [y0, y1]: [number, number],
  z: number,
): BufferGeometry {
  return quad([x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]);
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
  return [quad(a, b, c, d), quad(f, e, h, g)];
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

/** 점 둘마다 선분 하나 */
function segments3(points: readonly Point3[]): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute(
    "position",
    new Float32BufferAttribute(points.flat(), 3),
  );
  return geometry;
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

const SOLID_ROLES = ["body", "body-dim", "cut", "base", "wafer"] as const;

/**
 * 부품 하나. 불투명한 역할은 역할마다 하나로 합치고, `glass`와 `water`는 하나씩 둔다(렌즈 알을 따로
 * 센다). 모서리선은 유리, 물, 잘린 면을 뺀 면에서 뽑고 `lines`(렌즈 알의 테두리)를 더한다. 잘린 면은
 * 그 색 자체가 경계이고, 얇은 벽에 선을 두르면 선의 색으로 덮인다.
 */
function assemble(
  id: PartGeometry["id"],
  solids: Partial<Record<(typeof SOLID_ROLES)[number], BufferGeometry[]>>,
  clear: Face[] = [],
  lines: BufferGeometry[] = [],
): PartGeometry {
  const faces: Face[] = [];
  for (const role of SOLID_ROLES) {
    const geometries = solids[role];
    if (geometries?.length) faces.push({ role, geometry: merge(geometries) });
  }
  const edges = merge([
    ...faces
      .filter((f) => f.role !== "cut")
      .map((f) => new EdgesGeometry(f.geometry, EDGE_ANGLE_DEG)),
    ...lines,
  ]);
  return { id, faces: [...faces, ...clear], edges };
}

/** 바닥에 선 캐비닛. 굽, 문짝의 이음매, 손잡이, 방열 홈이 있고 윗면의 목에서 빛이 나간다. */
function laser(segments: number): PartGeometry {
  const front = LASER_Z + LASER_D / 2;
  const left = LASER_X - LASER_W / 2;
  const floor = LASER_Y - LASER_H / 2;
  const top = LASER_Y + LASER_H / 2;
  const plinth = 0.04;
  const collar = 0.02;
  // 몸체의 위아래
  const [low, high] = [floor + plinth, top - collar];
  const tall = high - low;
  const port = new CylinderGeometry(
    TUBE_RADIUS * 1.4,
    TUBE_RADIUS * 1.4,
    collar,
    segments / 2,
  ).translate(LASER_OUT[0], top - collar / 2, LASER_OUT[2]);
  const onFront = (w: number, h: number, x: number, y: number, deep = 0.006) =>
    box([w, h, deep], [x, y, front]);
  // 두 문짝과 위의 판을 가르는 이음매
  const seams = [
    onFront(0.008, tall * 0.78, LASER_X, low + tall * 0.4),
    onFront(LASER_W * 0.92, 0.008, LASER_X, low + tall * 0.81),
  ];
  const handles = [-0.022, 0.022].map((dx) =>
    onFront(0.012, 0.09, LASER_X + dx, low + tall * 0.52, 0.02),
  );
  // 오른쪽 문 아래와 왼쪽 옆면의 방열 홈
  const slats = [0, 1, 2, 3].flatMap((i) => {
    const y = low + 0.06 + i * 0.032;
    return [
      onFront(LASER_W * 0.3, 0.012, LASER_X + LASER_W * 0.25, y),
      box([0.006, 0.012, LASER_D * 0.6], [left, y, LASER_Z]),
    ];
  });
  return assemble("laser", {
    body: [
      box([LASER_W, tall, LASER_D], [LASER_X, low + tall / 2, LASER_Z]),
      port,
    ],
    "body-dim": [
      box(
        [LASER_W - 0.03, plinth, LASER_D - 0.03],
        [LASER_X, floor + plinth / 2, LASER_Z],
      ),
      ...seams,
      ...handles,
      ...slats,
    ],
  });
}

/**
 * 빔 전달관. 캐비닛 윗면에서 위로 올라가는 구간, 굽이의 덮개, 조명계의 왼쪽 벽까지 가는 가로 구간이다.
 * 셋 다 카메라 쪽(+z) 절반을 잘라 안의 심선이 보인다. 자른 평면에는 벽의 두께를 덮는 잘린 면을 둔다.
 */
function tube(segments: number): PartGeometry {
  const [x, y0, z] = beamPoints.laser;
  const [, y] = beamPoints.elbow;
  const wall = -PARTS.illuminator.size[0] / 2;
  const s = ELBOW_HALF;
  const half = segments / 2;
  // 원점의 세로축을 도는 반쪽 관을 두고 놓는다. 눕혀도(z축 회전) 뒤쪽 절반은 뒤에 남는다.
  const upright = (g: BufferGeometry, at: number) => g.translate(x, at, z);
  const level = (g: BufferGeometry, at: number) =>
    g.rotateZ(-Math.PI / 2).translate(at, y, z);
  const pipe = (length: number, radius: number, flip: boolean) =>
    shell(radius, radius, -length / 2, length / 2, BACK, half, flip);
  // 이음 고리
  const flange = () =>
    new CylinderGeometry(
      TUBE_RADIUS * 1.35,
      TUBE_RADIUS * 1.35,
      0.022,
      half,
      1,
      true,
      BACK.start,
      BACK.length,
    );
  const rise = y - s - y0;
  const run = wall - (x + s);
  // 굽이의 덮개: 뒤, 위, 바깥쪽의 판. 앞과 빛이 드나드는 두 면은 열려 있다.
  const t = COVER_THICKNESS;
  const cover = [
    box([2 * s, 2 * s, t], [x, y, z - s + t / 2]),
    box([2 * s, t, s - t], [x, y + s - t / 2, z - (s - t) / 2]),
    box([t, 2 * s - t, s - t], [x - s + t / 2, y - t / 2, z - (s - t) / 2]),
  ];
  // 빛을 옆으로 꺾는 거울
  const mirror = new BoxGeometry(0.1, 0.008, 0.045)
    .rotateZ(Math.PI / 4)
    .translate(x, y, z - 0.045 / 2);
  // 자른 평면의 면: 관마다 벽을 따라 난 두 띠, 이음 고리의 두 조각, 덮개의 잘린 테두리
  const front = z + CUT_LIFT;
  const sides = (from: number, to: number) =>
    [
      [-to, -from],
      [from, to],
    ] as [number, number][];
  const collarRadius = TUBE_RADIUS * 1.35;
  const cut = [
    ...sides(TUBE_INNER, TUBE_RADIUS).flatMap(([a, b]) => [
      facing([x + a, x + b], [y0, y - s], front),
      facing([x + s, wall], [y + a, y + b], front),
    ]),
    ...sides(TUBE_RADIUS, collarRadius).flatMap(([a, b]) => [
      ...[y0 + 0.011, y - s - 0.011].map((at) =>
        facing([x + a, x + b], [at - 0.011, at + 0.011], front),
      ),
      ...[x + s + 0.011, wall - 0.011].map((at) =>
        facing([at - 0.011, at + 0.011], [y + a, y + b], front),
      ),
    ]),
    facing([x - s, x + s], [y + s - t, y + s], front),
    facing([x - s, x - s + t], [y - s, y + s - t], front),
  ];
  return assemble("tube", {
    cut,
    body: [
      upright(pipe(rise, TUBE_RADIUS, false), y0 + rise / 2),
      level(pipe(run, TUBE_RADIUS, false), wall - run / 2),
      upright(flange(), y0 + 0.011),
      upright(flange(), y - s - 0.011),
      level(flange(), x + s + 0.011),
      level(flange(), wall - 0.011),
      ...cover,
      mirror,
    ],
    "body-dim": [
      upright(pipe(rise, TUBE_INNER, true), y0 + rise / 2),
      level(pipe(run, TUBE_INNER, true), wall - run / 2),
    ],
  });
}

function illuminator(segments: number): PartGeometry {
  const [, cy] = PARTS.illuminator.center;
  const [w, h, d] = PARTS.illuminator.size;
  const t = 0.018;
  const bottom = cy - h / 2;
  const top = cy + h / 2;
  // 아래는 빛이 나가도록 가운데를 비운 틀이다. 옆 조각은 앞 끝을 안으로 물려, 위에서 내려다볼 때
  // 레티클의 무늬를 덮지 않는다(composition.test.ts).
  const hole = 0.24;
  const side = (w - hole) / 2;
  const rear = -d / 2 + t;
  const lip = d / 2 - 0.09;
  const walls = [
    box([w, t, d], [0, top - t / 2, 0]),
    box([w, h - 2 * t, t], [0, cy, -d / 2 + t / 2]),
    box([t, h - 2 * t, d - t], [-w / 2 + t / 2, cy, t / 2]),
    box([t, h - 2 * t, d - t], [w / 2 - t / 2, cy, t / 2]),
    box(
      [side, t, lip - rear],
      [-(hole + side) / 2, bottom + t / 2, (lip + rear) / 2],
    ),
    box(
      [side, t, lip - rear],
      [(hole + side) / 2, bottom + t / 2, (lip + rear) / 2],
    ),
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
    .translate(...beamPoints.fold);
  // 광원 원판을 잡는 고리
  const [, sy] = sourceCenter;
  const holder = annulus(
    sourceRadius,
    sourceRadius + 0.02,
    sy - 0.002,
    FULL,
    segments,
  );
  const thickness = ILLUMINATOR_H * 0.12;
  const lenses = [
    { y: inIlluminator(-0.16), r: 0.095 },
    { y: inIlluminator(-0.33), r: 0.11 },
  ];
  // 열린 앞에서 보이는 벽의 두께: 윗벽, 두 옆벽, 그리고 앞 끝을 물린 바닥 틀의 끝
  const opening = d / 2 + CUT_LIFT;
  const cut = [
    facing([-w / 2, w / 2], [top - t, top], opening),
    facing([-w / 2, -w / 2 + t], [bottom + t, top - t], opening),
    facing([w / 2 - t, w / 2], [bottom + t, top - t], opening),
    ...[-1, 1].map((sign) => {
      const [a, b] = [(sign * hole) / 2, (sign * w) / 2].sort((p, q) => p - q);
      return facing([a, b], [bottom, bottom + t], lip + CUT_LIFT);
    }),
  ];
  return assemble(
    "illuminator",
    { body: [...walls, mirror, holder], "body-dim": liners, cut },
    lenses.map(({ y, r }) => ({
      role: "glass" as const,
      geometry: element(r, thickness, y, segments),
    })),
    lenses.map(({ y, r }) => circle(r, y, FULL, segments)),
  );
}

function reticle(): PartGeometry {
  const [w, , d] = PARTS.reticle.size;
  const railW = 0.066;
  // 뒤와 양옆만 있는 틀. 앞은 열려 있다.
  const rails = [
    box([railW, 0.045, d], [-(w - railW) / 2, RAIL_Y, 0]),
    box([railW, 0.045, d], [(w - railW) / 2, RAIL_Y, 0]),
    box([w - 2 * railW, 0.045, 0.08], [0, RAIL_Y, -d / 2 + 0.04]),
  ];
  // 판을 잡는 받침. 윗면이 판의 아랫면이라 판을 가리지 않는다.
  const rim = 0.026;
  const outer = PLATE + 2 * rim;
  const arm = (w - 2 * railW - outer) / 2;
  const underside = HEIGHTS.plateTop - PLATE_THICKNESS;
  const [rimY, armY] = [underside - 0.007, underside - 0.008];
  const carriage = [
    box([rim, 0.014, outer], [-(PLATE + rim) / 2, rimY, 0]),
    box([rim, 0.014, outer], [(PLATE + rim) / 2, rimY, 0]),
    box([PLATE, 0.014, rim], [0, rimY, -(PLATE + rim) / 2]),
    box([PLATE, 0.014, rim], [0, rimY, (PLATE + rim) / 2]),
    box([arm, 0.012, 0.03], [-(outer + arm) / 2, armY, 0]),
    box([arm, 0.012, 0.03], [(outer + arm) / 2, armY, 0]),
  ];
  const plate = box(
    [PLATE, PLATE_THICKNESS, PLATE],
    [0, HEIGHTS.plateTop - PLATE_THICKNESS / 2, 0],
  );
  return assemble(
    "reticle",
    { body: rails, "body-dim": carriage },
    [{ role: "glass", geometry: plate }],
    [new EdgesGeometry(plate, EDGE_ANGLE_DEG)],
  );
}

/** 렌즈 알 일곱의 [높이, 반지름, 두께]. 위의 셋과 아래의 넷 사이가 조리개의 자리다. */
const LENS_ELEMENTS: readonly [number, number, number][] = [
  [inBarrel(0.9), 0.165, 0.029],
  [inBarrel(0.71), 0.2, 0.04],
  [inBarrel(0.53), 0.18, 0.027],
  [inBarrel(0.21), 0.195, 0.038],
  [inBarrel(0.015), 0.17, 0.029],
  [inTaper(0.61), 0.12, 0.046],
  [inTaper(0.056), 0.062, 0.044],
];

function lens(segments: number): PartGeometry {
  const R = LENS_RADIUS;
  const wall = 0.016;
  const { nose, taperTop, barrelTop, lensTop } = HEIGHTS;
  // 겉의 띠의 높이
  const band = 0.022;
  const collar = R * 0.84;
  const body = [
    // 곧은 경통과 아래의 좁아지는 끝
    shell(R, R, taperTop, barrelTop, BARREL, segments),
    shell(R, NOSE_RADIUS, nose, taperTop, BARREL, segments),
    // 위의 목과 턱
    annulus(collar, R, barrelTop, BARREL, segments),
    shell(collar, collar, barrelTop, lensTop, BARREL, segments),
    annulus(collar - wall, collar, lensTop, BARREL, segments),
    // 겉의 띠
    ...[0.07, 0.62, 0.87]
      .map(inBarrel)
      .flatMap((y) => [
        shell(R + 0.008, R + 0.008, y, y + band, BARREL, segments),
        annulus(R, R + 0.008, y + band, BARREL, segments),
      ]),
    // 렌즈 알을 잡는 테
    ...LENS_ELEMENTS.map(([y, r]) =>
      annulus(r, r + 0.012, y, BARREL, segments),
    ),
  ];
  // 잘린 면
  const cut = [
    ...cuts(
      { y: barrelTop, inner: R - wall, outer: R },
      { y: taperTop, inner: R - wall, outer: R },
      BARREL,
    ),
    ...cuts(
      { y: taperTop, inner: R - wall, outer: R },
      { y: nose, inner: NOSE_RADIUS - wall, outer: NOSE_RADIUS },
      BARREL,
    ),
    ...cuts(
      { y: lensTop, inner: collar - wall, outer: collar },
      { y: barrelTop, inner: collar - wall, outer: collar },
      BARREL,
    ),
  ];
  const inner = [
    shell(R - wall, R - wall, taperTop, barrelTop, BARREL, segments, true),
    shell(R - wall, NOSE_RADIUS - wall, nose, taperTop, BARREL, segments, true),
    shell(
      collar - wall,
      collar - wall,
      barrelTop,
      lensTop,
      BARREL,
      segments,
      true,
    ),
  ];
  return assemble(
    "lens",
    { body, "body-dim": inner, cut },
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
  const inner = HOOD_BORE;
  const step = outer * 0.86;
  const mid = bottom + (top - bottom) * 0.55;
  const half = segments / 2;
  // 뒤쪽 절반만 남긴다. 축을 지나는 단면이 보인다. 넓은 테와 그 위의 목, 두 단이다.
  const body = [
    shell(outer, outer, bottom, mid, BACK, half),
    annulus(step, outer, mid, BACK, half),
    shell(step, step, mid, top, BACK, half),
    annulus(inner, step, top, BACK, half),
    // 물을 잡는 꼭대기의 평판. 이 높이에서는 시선이 광축 뒤를 지나지 않아 무늬를 가리지 않는다.
    annulus(WATER_RADIUS + 0.001, inner, top, BACK, half),
  ];
  const cut = [
    ...cuts({ y: mid, inner, outer }, { y: bottom, inner, outer }, BACK),
    ...cuts(
      { y: top, inner, outer: step },
      { y: mid, inner, outer: step },
      BACK,
    ),
  ];
  const liner = [shell(inner, inner, bottom, top, BACK, half, true)];
  // 물: 고리가 잡고 있는 몸통만 면이다. 그 아래와 잘린 단면은 선으로만 그려, 웨이퍼 무늬 위에 반투명한
  // 면이 서지 않는다(D-42 L5).
  const r = WATER_RADIUS;
  const water = merge([
    // 열린 앞에서 뒤쪽 벽의 안을 본다.
    shell(r, r, bottom, WATER_TOP, BACK, half, true),
    annulus(0.001, r, WATER_TOP, BACK, half),
  ]);
  // 웨이퍼에 닿는 뒤쪽 반원, 단면의 두 옆선과 윗선. 바닥선은 무늬의 가운데를 가로지르므로 긋지 않는다.
  const floor = HEIGHTS.wafer + 0.001;
  const outline = [
    circle(r, floor, BACK, half),
    segments3([
      [-r, floor, 0],
      [-r, WATER_TOP, 0],
      [r, floor, 0],
      [r, WATER_TOP, 0],
      [-r, WATER_TOP, 0],
      [r, WATER_TOP, 0],
    ]),
  ];
  return assemble(
    "hood",
    { body, "body-dim": liner, cut },
    [{ role: "water", geometry: water }],
    [new EdgesGeometry(water, EDGE_ANGLE_DEG), ...outline],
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
    wafer: [disc(WAFER_RADIUS, 0.166, HEIGHTS.wafer)],
  });
}

/** 뒤의 기둥과 부품마다의 받침. 빛과 열린 면을 가리지 않는 뒤쪽에 둔다. */
function support(): PartGeometry {
  const z = -0.34;
  // 기둥은 조명계의 가운데 높이까지 선다. 팔은 조명계, 레티클 스테이지, 곧은 경통에 닿는다.
  const columnTop = ILLUMINATOR_Y;
  const column = box([0.16, columnTop, 0.08], [0, columnTop / 2, z]);
  const arm = (y: number, to: number, width: number) =>
    box([width, 0.045, to - (z + 0.04)], [0, y, (to + z + 0.04) / 2]);
  const foot = box([0.36, 0.035, 0.2], [0, 0.0175, z]);
  return assemble("support", {
    base: [
      column,
      foot,
      arm(inIlluminator(-0.35), -PARTS.illuminator.size[2] / 2, 0.12),
      arm(RAIL_Y, -PARTS.reticle.size[2] / 2, 0.12),
      arm(inBarrel(0.52), -LENS_RADIUS, 0.12),
    ],
  });
}

/**
 * 지시선이 닿는 점. 부품의 겉에서 처음 시점의 카메라에 보이고, 윤곽선에서 안쪽이라 그 자리를 누르면
 * 그 부품이 잡힌다.
 */
export const labelAnchors: Readonly<Record<PartId, Point3>> = {
  laser: [
    LASER_X - LASER_W / 2 + 0.03,
    LASER_Y + LASER_H / 4,
    LASER_Z + LASER_D / 2,
  ],
  illuminator: [
    PARTS.illuminator.size[0] / 2,
    PARTS.illuminator.center[1],
    PARTS.illuminator.size[2] / 4,
  ],
  reticle: [PARTS.reticle.size[0] / 2, RAIL_Y, PARTS.reticle.size[2] / 4],
  lens: [LENS_RADIUS * 0.85, PARTS.lens.center[1], 0],
  hood: [HOOD_RADIUS * 0.7, (HOOD_Y.bottom + HOOD_Y.top) / 2, 0],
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
