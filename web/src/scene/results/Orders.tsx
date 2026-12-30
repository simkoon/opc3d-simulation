// 레티클에서 렌즈 퓨필까지의 회절 차수, 또는 반복되지 않는 패턴의 이어진 스펙트럼(D-28, SCN-02,
// T-02.1-45). 방향과 통과 비율은 코어가 준 것이고 고르기와 선분은 orders.ts가 한다. 선의 모양과 퓨필 면의
// 기호가 상태를 말해 색에만 기대지 않는다: 통과는 굵은 실선과 채운 점, 일부 통과는 퓨필 아래가 가는 선이고
// 점이 든 고리, 막힘은 점선과 가로 막대와 빈 고리다.
//
// 기호는 카메라를 본다. 퓨필 면에 눕히면 렌즈 정거장의 낮은 시선에서 점과 고리가 가는 금이 된다.
//
// 선과 기호의 버퍼는 가장 큰 크기로 한 번 만들고 내용만 바꾼다. 값을 바꿔도 GPU 자원을 새로 만들지
// 않는다(T-02.1-42, T-02.1-46).

import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import type { InterleavedBufferAttribute } from "three";
import {
  BufferAttribute,
  BufferGeometry,
  CircleGeometry,
  Color,
  CylinderGeometry,
  type DataTexture,
  DoubleSide,
  InstancedMesh,
  LineBasicMaterial,
  LineDashedMaterial,
  LineSegments,
  type Material,
  Matrix4,
  MeshBasicMaterial,
  PlaneGeometry,
  type Quaternion,
  RingGeometry,
  Vector3,
} from "three";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import type { PupilContent, PupilData } from "../../compute/types";
import { dimMaterial } from "../dim";
import {
  MAX_ORDERS,
  ORDER_LIMIT,
  type OrderDrawing,
  orderSegments,
  selectOrders,
} from "../orders";
import { apertureCenter, apertureMaxRadius, beamPoints } from "../parts";
import { makeDataTexture, spectrumBytes } from "../textures";
import {
  CONE_OPACITY,
  NOT_COMPUTED_OPACITY,
  type SceneColors,
} from "../tokens";

const { reticle: RETICLE, wafer: WAFER } = beamPoints;

/** 통과한 차수의 선 굵기(px) */
const SOLID_WIDTH = 2;
/** 점선의 칸(장면 단위) */
const DASH = { dashSize: 0.016, gapSize: 0.012 };
/** 퓨필 면의 기호의 반지름과, 고리 안쪽의 비, 고리 안의 점의 비 */
const SYMBOL_RADIUS = 0.012;
const RING_INNER = 0.62;
const INNER_DOT = 0.34;
/** 기호는 조리개 날(반투명) 뒤에 그려야 날에 덮이지 않는다. 날은 깊이를 쓰지 않는다. */
const SYMBOL_ORDER = 10;
/** 스펙트럼 원판이 조리개 면보다 위에 서는 높이 */
const LIFT = 0.002;
/** 빛이 가로축에만 있는 스펙트럼의 띠의 높이(장면 단위) */
const BAND = 0.06;
/** 선분의 최대 수: 통과는 차수마다 둘이다. */
const CAPACITY = { solid: 2 * MAX_ORDERS, other: MAX_ORDERS };

function plainLines(
  segments: number,
  material: LineBasicMaterial,
): LineSegments {
  const geometry = new BufferGeometry().setAttribute(
    "position",
    new BufferAttribute(new Float32Array(segments * 6), 3),
  );
  const lines = new LineSegments(geometry, material);
  lines.frustumCulled = false;
  return lines;
}

/** 선과 기호의 객체. 색이 바뀌지 않으면 하나를 계속 쓴다. */
function objects(colors: SceneColors) {
  const beam = { color: colors.beam, toneMapped: false };
  const edge = { color: colors["scene-edge"], toneMapped: false };

  const solid = new LineSegments2(
    new LineSegmentsGeometry().setPositions(
      new Float32Array(CAPACITY.solid * 6),
    ),
    new LineMaterial({ color: colors.beam, linewidth: SOLID_WIDTH }),
  );
  solid.material.toneMapped = false;
  solid.frustumCulled = false;

  const thin = plainLines(CAPACITY.other, new LineBasicMaterial(beam));
  const bars = plainLines(CAPACITY.other, new LineBasicMaterial(edge));
  const dashed = plainLines(
    CAPACITY.other,
    new LineDashedMaterial({ ...edge, ...DASH }),
  );
  dashed.geometry.setAttribute(
    "lineDistance",
    new BufferAttribute(new Float32Array(CAPACITY.other * 2), 1),
  );

  const disc = new CircleGeometry(SYMBOL_RADIUS, 16);
  const ring = new RingGeometry(SYMBOL_RADIUS * RING_INNER, SYMBOL_RADIUS, 24);
  const symbols = (geometry: BufferGeometry, color: typeof beam) => {
    const mesh = new InstancedMesh(
      geometry,
      new MeshBasicMaterial({ ...color, transparent: true }),
      MAX_ORDERS,
    );
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.renderOrder = SYMBOL_ORDER;
    return mesh;
  };

  return {
    solid,
    thin,
    bars,
    dashed,
    dots: symbols(disc, beam),
    rings: symbols(ring, beam),
    blocked: symbols(ring, edge),
  };
}

type Objects = ReturnType<typeof objects>;

function dispose(o: Objects): void {
  for (const line of [o.solid, o.thin, o.bars, o.dashed]) {
    line.geometry.dispose();
    (line.material as LineBasicMaterial).dispose();
  }
  for (const mesh of [o.dots, o.rings, o.blocked]) {
    mesh.geometry.dispose();
    (mesh.material as MeshBasicMaterial).dispose();
    mesh.dispose();
  }
}

/** 선분 목록을 준비한 버퍼에 옮긴다. */
function writeLines(lines: LineSegments, values: number[]): void {
  const position = lines.geometry.getAttribute("position") as BufferAttribute;
  position.array.set(values);
  position.needsUpdate = true;
  lines.geometry.setDrawRange(0, values.length / 3);
}

function write(o: Objects, drawing: OrderDrawing): void {
  const start = o.solid.geometry.getAttribute(
    "instanceStart",
  ) as InterleavedBufferAttribute;
  start.data.array.set(drawing.solid);
  start.data.needsUpdate = true;
  o.solid.geometry.instanceCount = drawing.solid.length / 6;

  writeLines(o.thin, drawing.thin);
  writeLines(o.bars, drawing.bars);
  writeLines(o.dashed, drawing.dashed);
  // 점선의 길이는 선분마다 0에서 시작한다.
  const distance = o.dashed.geometry.getAttribute(
    "lineDistance",
  ) as BufferAttribute;
  for (let i = 0; 6 * i < drawing.dashed.length; i++) {
    const [ax, ay, az, bx, by, bz] = drawing.dashed.slice(6 * i, 6 * i + 6);
    distance.setX(2 * i, 0);
    distance.setX(2 * i + 1, Math.hypot(bx - ax, by - ay, bz - az));
  }
  distance.needsUpdate = true;
}

/** 기호를 자리에 놓고 카메라를 보게 한다. */
function placeSymbols(
  o: Objects,
  symbols: OrderDrawing["symbols"],
  facing: Quaternion,
): void {
  const counts = new Map<InstancedMesh, number>([
    [o.dots, 0],
    [o.rings, 0],
    [o.blocked, 0],
  ]);
  const matrix = new Matrix4();
  const at = new Vector3();
  const size = new Vector3();
  const put = (mesh: InstancedMesh, scale: number) => {
    const n = counts.get(mesh) ?? 0;
    mesh.setMatrixAt(n, matrix.compose(at, facing, size.setScalar(scale)));
    counts.set(mesh, n + 1);
  };
  for (const { position, kind } of symbols) {
    at.set(...position);
    if (kind === "dot") put(o.dots, 1);
    else if (kind === "ring") put(o.blocked, 1);
    else {
      put(o.rings, 1);
      put(o.dots, INNER_DOT);
    }
  }
  for (const [mesh, count] of counts) {
    mesh.count = count;
    mesh.instanceMatrix.needsUpdate = true;
  }
}

function Lines({
  content,
  naMax,
  colors,
  dimmed,
}: {
  content: Extract<PupilContent, { kind: "orders" }>;
  naMax: number;
  colors: SceneColors;
  dimmed: boolean;
}) {
  const drawn = useMemo(() => objects(colors), [colors]);
  useEffect(() => () => dispose(drawn), [drawn]);
  const symbols = useRef<OrderDrawing["symbols"]>([]);
  const invalidate = useThree((s) => s.invalidate);
  useLayoutEffect(() => {
    const drawing = orderSegments(selectOrders(content.orders), {
      reticle: RETICLE,
      wafer: WAFER,
      apertureCenter,
      apertureMaxRadius,
      naMax,
    });
    write(drawn, drawing);
    symbols.current = drawing.symbols;
    invalidate();
  }, [drawn, content, naMax, invalidate]);
  useLayoutEffect(() => {
    for (const line of [drawn.solid, drawn.thin, drawn.bars, drawn.dashed]) {
      dimMaterial(line.material as Material, dimmed);
    }
    for (const mesh of [drawn.dots, drawn.rings, drawn.blocked]) {
      dimMaterial(mesh.material as Material, dimmed, { transparent: true });
    }
    invalidate();
  }, [drawn, dimmed, invalidate]);
  useFrame(({ camera }) => {
    placeSymbols(drawn, symbols.current, camera.quaternion);
  });
  return Object.values(drawn).map((object) => (
    <primitive key={object.uuid} object={object} dispose={null} />
  ));
}

/** 퓨필 면의 스펙트럼과 레티클에서 조리개까지의 옅은 원뿔. 선은 긋지 않는다. */
function Spectrum({
  content,
  na,
  naMax,
  colors,
  dimmed,
}: {
  content: Extract<PupilContent, { kind: "continuous" }>;
  na: number;
  naMax: number;
  colors: SceneColors;
  dimmed: boolean;
}) {
  const { nx, ny, step } = content;
  const k = apertureMaxRadius / naMax;
  const line = ny === 1;

  const texture = useMemo(
    () => makeDataTexture(new Uint8Array(nx * ny * 4), nx, ny),
    [nx, ny],
  );
  useEffect(() => () => texture.dispose(), [texture]);

  const plane = useMemo(() => {
    const radius = ORDER_LIMIT * k;
    const geometry = line
      ? new PlaneGeometry(2 * radius, BAND)
      : new CircleGeometry(radius, 64);
    return geometry.rotateX(-Math.PI / 2);
  }, [k, line]);
  useEffect(() => () => plane.dispose(), [plane]);

  const cone = useMemo(
    () =>
      new CylinderGeometry(
        0,
        1,
        RETICLE[1] - apertureCenter[1],
        48,
        1,
        true,
      ).translate(0, (RETICLE[1] + apertureCenter[1]) / 2, 0),
    [],
  );
  useEffect(() => () => cone.dispose(), [cone]);

  const invalidate = useThree((s) => s.invalidate);
  useLayoutEffect(() => {
    const hex = new Color(colors["scene-edge"]).getHex();
    (texture.image.data as Uint8Array).set(
      spectrumBytes(content, [hex >> 16, (hex >> 8) & 255, hex & 255]),
    );
    // 면의 u, v가 방향 사인 -ORDER_LIMIT ~ ORDER_LIMIT에 걸친다. 표본 전체는 nx * step이다.
    const across = (count: number): [number, number] => {
      const span = (2 * ORDER_LIMIT) / (step * count);
      return [0.5 - span / 2, span];
    };
    const [u, width] = across(nx);
    const [v, height] = line ? [0, 1] : across(ny);
    (texture as DataTexture).offset.set(u, v);
    texture.repeat.set(width, height);
    texture.needsUpdate = true;
    invalidate();
  }, [texture, content, colors, nx, ny, step, line, invalidate]);

  const radius = (apertureMaxRadius * na) / naMax;
  return (
    <group>
      <mesh
        geometry={plane}
        position={[
          apertureCenter[0],
          apertureCenter[1] + LIFT,
          apertureCenter[2],
        ]}
        dispose={null}
      >
        <meshBasicMaterial
          map={texture}
          opacity={dimmed ? NOT_COMPUTED_OPACITY : 1}
          transparent
          depthWrite={false}
          side={DoubleSide}
          toneMapped={false}
        />
      </mesh>
      <mesh geometry={cone} scale={[radius, 1, radius]} dispose={null}>
        <meshBasicMaterial
          color={colors.beam}
          opacity={CONE_OPACITY * (dimmed ? NOT_COMPUTED_OPACITY : 1)}
          transparent
          depthWrite={false}
          side={DoubleSide}
          toneMapped={false}
        />
      </mesh>
    </group>
  );
}

export function Orders({
  pupil: { content, na },
  naMax,
  colors,
  dimmed = false,
}: {
  pupil: PupilData;
  /** 코어의 NA 컨트롤의 최댓값. 조리개 고리와 같은 배율을 쓴다. */
  naMax: number;
  colors: SceneColors;
  /** 계산되지 않음 */
  dimmed?: boolean;
}) {
  return content.kind === "orders" ? (
    <Lines content={content} naMax={naMax} colors={colors} dimmed={dimmed} />
  ) : (
    <Spectrum
      content={content}
      na={na}
      naMax={naMax}
      colors={colors}
      dimmed={dimmed}
    />
  );
}
