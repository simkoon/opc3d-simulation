// 레티클에서 렌즈 퓨필까지의 회절 차수, 또는 반복되지 않는 패턴의 이어진 스펙트럼(D-28, SCN-02,
// T-02.1-45). 방향과 통과 비율은 코어가 준 것이고 고르기, 선분, 윤곽은 orders.ts가 한다.
//
// 퓨필 면의 차수는 광원 모양의 윤곽이다(D-42 L8). 2D의 퓨필 그림과 같은 호, 같은 자리, 같은 선택이다.
// 조리개 안은 밝고, 조리개 밖의 경통 안은 흐리고, 경통 밖은 그리지 않는다. 윤곽을 그리지 않는 차수(상이
// 겹치는 큰 피치와 콘택 격자)에는 기호(채운 점, 점이 든 고리, 빈 고리)가 남아 그리는 차수마다 표시가
// 하나다. 선의 모양이 통과 상태를 말해 색에만 기대지 않는다: 통과는 굵은 실선, 일부 통과는 퓨필 아래가
// 가는 선, 막힘은 점선과 가로 막대다.
//
// 기호는 카메라를 본다. 퓨필 면에 눕히면 렌즈 정거장의 낮은 시선에서 점과 고리가 가는 금이 된다. 윤곽은
// 퓨필 면의 기하라 그 면에 눕는다.
//
// 선, 윤곽, 기호의 버퍼는 가장 큰 크기로 한 번 만들고 내용만 바꾼다. 값을 바꿔도 GPU 자원을 새로 만들지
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
  DoubleSide,
  InstancedMesh,
  LineBasicMaterial,
  LineDashedMaterial,
  LineSegments,
  type Material,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  type Quaternion,
  RingGeometry,
  ShaderMaterial,
  Vector2,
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
  orderMarks,
  orderOutlines,
  orderSegments,
  outlineBands,
  selectOrders,
} from "../orders";
import {
  apertureCenter,
  apertureMaxRadius,
  barrelInnerRadius,
  beamPoints,
} from "../parts";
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
/** 스펙트럼 원판이 조리개 면보다 위에 서고 바탕이 아래에 서는 높이 */
const LIFT = 0.002;
/** 빛이 가로축에만 있는 스펙트럼의 띠의 높이(장면 단위) */
const BAND = 0.06;
/** 윤곽의 띠의 폭(장면 단위, 5 mm). 렌즈 정거장에서 옆은 2px 남짓, 비스듬히 눕는 앞뒤는 그보다 가늘다. */
const OUTLINE_WIDTH = 0.005;
/** 조리개 밖의 경통 안에 든 윤곽과 스펙트럼의 불투명도 */
const DIM_ZONE_OPACITY = 0.5;
/** 선분의 최대 수: 통과는 차수마다 둘이다. */
const CAPACITY = { solid: 2 * MAX_ORDERS, other: MAX_ORDERS };
/**
 * 윤곽의 띠의 최대 꼭짓점 수. 차수마다 광원의 고리를 모두 긋는데, 겹치지 않는 조각들의 점은 5도 분할에서
 * 160개를 넘지 않고 점마다 꼭짓점이 여섯이다. 넘으면 버퍼를 새로 만든다(`writeOutlines`).
 */
const OUTLINE_VERTICES = 6 * 160 * MAX_ORDERS;

// 윤곽과 스펙트럼의 구역은 퓨필 면에서 중심까지의 거리다. orders.ts의 `pupilZone`과 같은 식이다.
const ZONE = `
uniform float aperture;
uniform float barrel;
varying vec2 vPupil;

float pupilZone() {
  float r = length(vPupil);
  if (r > barrel) discard;
  return r <= aperture ? 1.0 : ${DIM_ZONE_OPACITY.toFixed(2)};
}
`;

const OUTLINE_VERTEX = `
uniform vec2 center;
varying vec2 vPupil;

void main() {
  vPupil = position.xz - center;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const OUTLINE_FRAGMENT = `
uniform vec3 color;
uniform float opacity;
${ZONE}
void main() {
  gl_FragColor = vec4(color, opacity * pupilZone());
  #include <colorspace_fragment>
}
`;

// 스펙트럼 면의 형상은 퓨필 중심이 원점이라 `position.xz`가 중심에서의 차다.
const SPECTRUM_VERTEX = `
uniform vec2 uvOffset;
uniform vec2 uvRepeat;
varying vec2 vSample;
varying vec2 vPupil;

void main() {
  vSample = uvOffset + uv * uvRepeat;
  vPupil = position.xz;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

// 색은 텍스처의 RGB(빛의 색 한 가지)이고 크기는 알파다. 알파를 키우거나 감마를 주지 않는다(T-02.1-75).
const SPECTRUM_FRAGMENT = `
uniform sampler2D spectrum;
uniform float opacity;
varying vec2 vSample;
${ZONE}
void main() {
  vec4 value = texture2D(spectrum, vSample);
  gl_FragColor = vec4(value.rgb, value.a * opacity * pupilZone());
  #include <colorspace_fragment>
}
`;

function outlineMaterial(color: string): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: {
      color: { value: new Color(color) },
      center: { value: new Vector2(apertureCenter[0], apertureCenter[2]) },
      aperture: { value: apertureMaxRadius },
      barrel: { value: barrelInnerRadius },
      opacity: { value: 1 },
    },
    vertexShader: OUTLINE_VERTEX,
    fragmentShader: OUTLINE_FRAGMENT,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    toneMapped: false,
  });
}

function plainLines(segments: number, material: Material): LineSegments {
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
  const outlines = new Mesh(
    new BufferGeometry().setAttribute(
      "position",
      new BufferAttribute(new Float32Array(OUTLINE_VERTICES * 3), 3),
    ),
    outlineMaterial(colors.beam),
  );
  outlines.frustumCulled = false;
  outlines.renderOrder = SYMBOL_ORDER;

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
    outlines,
    dots: symbols(disc, beam),
    rings: symbols(ring, beam),
    blocked: symbols(ring, edge),
  };
}

type Objects = ReturnType<typeof objects>;

function dispose(o: Objects): void {
  for (const object of [o.solid, o.thin, o.bars, o.dashed, o.outlines]) {
    object.geometry.dispose();
    (object.material as Material).dispose();
  }
  for (const mesh of [o.dots, o.rings, o.blocked]) {
    mesh.geometry.dispose();
    (mesh.material as MeshBasicMaterial).dispose();
    mesh.dispose();
  }
}

/** 선분 또는 삼각형의 좌표 목록을 준비한 버퍼에 옮긴다. */
function writePositions(object: LineSegments | Mesh, values: number[]): void {
  const position = object.geometry.getAttribute("position") as BufferAttribute;
  position.array.set(values);
  position.needsUpdate = true;
  object.geometry.setDrawRange(0, values.length / 3);
}

/** 윤곽은 광원의 고리 수에 따라 길이가 달라진다. 준비한 버퍼보다 길면 전의 것을 버리고 새로 만든다. */
function writeOutlines(band: Mesh, values: number[]): void {
  const position = band.geometry.getAttribute("position") as BufferAttribute;
  if (values.length > position.array.length) {
    band.geometry.dispose();
    band.geometry.setAttribute(
      "position",
      new BufferAttribute(new Float32Array(values.length), 3),
    );
  }
  writePositions(band, values);
}

function write(o: Objects, drawing: OrderDrawing): void {
  const start = o.solid.geometry.getAttribute(
    "instanceStart",
  ) as InterleavedBufferAttribute;
  start.data.array.set(drawing.solid);
  start.data.needsUpdate = true;
  o.solid.geometry.instanceCount = drawing.solid.length / 6;

  writePositions(o.thin, drawing.thin);
  writePositions(o.bars, drawing.bars);
  writePositions(o.dashed, drawing.dashed);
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
  source,
  na,
  naMax,
  colors,
  dimmed,
  arcStepDeg,
}: {
  content: Extract<PupilContent, { kind: "orders" }>;
  source: PupilData["source"];
  na: number;
  naMax: number;
  colors: SceneColors;
  dimmed: boolean;
  arcStepDeg: number;
}) {
  const drawn = useMemo(() => objects(colors), [colors]);
  useEffect(() => () => dispose(drawn), [drawn]);
  const symbols = useRef<OrderDrawing["symbols"]>([]);
  const invalidate = useThree((s) => s.invalidate);
  useLayoutEffect(() => {
    const geometry = {
      reticle: RETICLE,
      wafer: WAFER,
      apertureCenter,
      apertureMaxRadius,
      naMax,
    };
    write(drawn, orderSegments(selectOrders(content.orders), geometry));
    // 퓨필 면의 표시는 차수마다 하나다: 윤곽을 그리는 차수와 기호를 남기는 차수.
    const { images, dots } = orderMarks(content, source);
    writeOutlines(
      drawn.outlines,
      outlineBands(
        orderOutlines(images, source, geometry, arcStepDeg),
        OUTLINE_WIDTH,
      ),
    );
    (drawn.outlines.material as ShaderMaterial).uniforms.aperture.value =
      (apertureMaxRadius * na) / naMax;
    symbols.current = orderSegments(dots, geometry).symbols;
    invalidate();
  }, [drawn, content, source, na, naMax, arcStepDeg, invalidate]);
  useLayoutEffect(() => {
    for (const line of [drawn.solid, drawn.thin, drawn.bars, drawn.dashed]) {
      dimMaterial(line.material as Material, dimmed);
    }
    const outlines = drawn.outlines.material as ShaderMaterial;
    dimMaterial(outlines, dimmed, { transparent: true });
    // 셰이더 재질은 `material.opacity`를 스스로 넘기지 않는다.
    outlines.uniforms.opacity.value = outlines.opacity;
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

/**
 * 퓨필 면의 스펙트럼과 레티클에서 조리개까지의 옅은 원뿔. 선은 긋지 않는다. 회색 경통 안에서 보이도록
 * 어두운 바탕(`scene-base`) 위에 빛의 색의 농담으로 그린다(D-42 L8). 조리개 밖은 흐리다.
 */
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
  // 차수와 같은 한계이고 경통의 안쪽보다 크지 않다.
  const disc = Math.min(ORDER_LIMIT * k, barrelInnerRadius);

  const texture = useMemo(
    () => makeDataTexture(new Uint8Array(nx * ny * 4), nx, ny),
    [nx, ny],
  );
  useEffect(() => () => texture.dispose(), [texture]);

  // 스펙트럼과 바탕이 함께 쓰는 형상
  const plane = useMemo(() => {
    const geometry = line
      ? new PlaneGeometry(2 * disc, BAND)
      : new CircleGeometry(disc, 64);
    return geometry.rotateX(-Math.PI / 2);
  }, [disc, line]);
  useEffect(() => () => plane.dispose(), [plane]);

  const material = useMemo(
    () =>
      new ShaderMaterial({
        uniforms: {
          spectrum: { value: texture },
          uvOffset: { value: new Vector2(0, 0) },
          uvRepeat: { value: new Vector2(1, 1) },
          aperture: { value: apertureMaxRadius },
          barrel: { value: barrelInnerRadius },
          opacity: { value: 1 },
        },
        vertexShader: SPECTRUM_VERTEX,
        fragmentShader: SPECTRUM_FRAGMENT,
        transparent: true,
        depthWrite: false,
        side: DoubleSide,
        toneMapped: false,
      }),
    [texture],
  );
  useEffect(() => () => material.dispose(), [material]);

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

  const radius = (apertureMaxRadius * na) / naMax;
  const invalidate = useThree((s) => s.invalidate);
  useLayoutEffect(() => {
    const hex = new Color(colors.beam).getHex();
    (texture.image.data as Uint8Array).set(
      spectrumBytes(content, [hex >> 16, (hex >> 8) & 255, hex & 255]),
    );
    texture.needsUpdate = true;
    // 면의 u, v가 방향 사인 -edge ~ edge에 걸친다(edge는 면의 끝). 표본 전체는 nx * step이다.
    const edge = disc / k;
    const across = (count: number): [number, number] => {
      const span = (2 * edge) / (step * count);
      return [0.5 - span / 2, span];
    };
    const [u, width] = across(nx);
    const [v, height] = line ? [0, 1] : across(ny);
    material.uniforms.uvOffset.value.set(u, v);
    material.uniforms.uvRepeat.value.set(width, height);
    invalidate();
  }, [
    texture,
    material,
    content,
    colors,
    nx,
    ny,
    step,
    line,
    disc,
    k,
    invalidate,
  ]);
  useLayoutEffect(() => {
    material.uniforms.aperture.value = radius;
    material.uniforms.opacity.value = dimmed ? NOT_COMPUTED_OPACITY : 1;
    invalidate();
  }, [material, radius, dimmed, invalidate]);

  const [x, y, z] = apertureCenter;
  return (
    <group>
      {/* 바탕은 조리개 날 바로 아래라 날이 그 위에 그려져 NA의 자리가 남는다. */}
      <mesh geometry={plane} position={[x, y - LIFT, z]}>
        <meshBasicMaterial
          color={colors["scene-base"]}
          side={DoubleSide}
          toneMapped={false}
        />
      </mesh>
      {/* 스펙트럼은 날에 덮이지 않게 윤곽과 같은 차례로 뒤에 그린다. */}
      <mesh
        geometry={plane}
        material={material}
        position={[x, y + LIFT, z]}
        renderOrder={SYMBOL_ORDER}
        dispose={null}
      />
      {/* 바탕과 원뿔에는 `dispose={null}`을 두지 않는다: 자식 재질에 물려져 재질이 남는다. 형상은 prop이라
          R3F가 버리지 않는다. */}
      <mesh geometry={cone} scale={[radius, 1, radius]}>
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
  pupil: { content, na, source },
  naMax,
  colors,
  dimmed = false,
  arcStepDeg,
}: {
  pupil: PupilData;
  /** 코어의 NA 컨트롤의 최댓값. 조리개 고리와 같은 배율을 쓴다. */
  naMax: number;
  colors: SceneColors;
  /** 계산되지 않음 */
  dimmed?: boolean;
  /** 윤곽의 호를 나누는 각. 낮은 화질에서는 두 배다. */
  arcStepDeg: number;
}) {
  return content.kind === "orders" ? (
    <Lines
      content={content}
      source={source}
      na={na}
      naMax={naMax}
      colors={colors}
      dimmed={dimmed}
      arcStepDeg={arcStepDeg}
    />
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
