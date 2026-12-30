// 장비 단계의 바닥: 멀어질수록 바탕색이 되는 원판과 1 m 격자의 좌표와 흐림 계수(D-42 L4). 안개를 쓰지
// 않는다. 가장자리의 색이 바탕색과 같아 어느 시점에서도 모서리가 보이지 않는다. three를 가져오지 않고
// 색을 모른다. 계수 0은 받침의 색, 1은 바탕색이다. 윗면은 y = 0이다.

import { FLOOR_FADE_START_M } from "./dimensions";

/** 흐림이 시작한 뒤 가장자리까지의 고리 수. 색이 띠로 보이지 않는다. */
const FADE_RINGS = 16;

/** 반지름 `r`의 흐림 계수. 시작까지 0이고 `radius`에서 1이 되는 매끄러운 곡선이다. */
function fadeAt(r: number, radius: number): number {
  if (r >= radius - 1e-9) return 1;
  if (r <= FLOOR_FADE_START_M) return 0;
  const t = (r - FLOOR_FADE_START_M) / (radius - FLOOR_FADE_START_M);
  return t * t * (3 - 2 * t);
}

function positive(value: number, name: string): void {
  if (!(value > 0 && Number.isFinite(value))) {
    throw new Error(`${name}은 0보다 커야 한다: ${value}`);
  }
}

/** 동심 고리로 나눈 원판. 삼각형은 모두 위를 본다. */
export function floorDisc(
  radius: number,
  segments: number,
): { positions: Float32Array; indices: number[]; fade: Float32Array } {
  positive(radius, "바닥의 반지름");
  if (!(Number.isInteger(segments) && segments >= 3)) {
    throw new Error(`바닥의 분할 수는 3 이상의 정수다: ${segments}`);
  }
  const start = Math.min(FLOOR_FADE_START_M, radius / 2);
  const rings = [
    start,
    ...Array.from(
      { length: FADE_RINGS },
      (_, i) => start + ((radius - start) * (i + 1)) / FADE_RINGS,
    ),
  ];
  // 꼭짓점 0은 가운데, 그 뒤로 고리마다 `segments`개
  const positions = [0, 0, 0];
  const fade = [0];
  for (const r of rings) {
    for (let i = 0; i < segments; i += 1) {
      const theta = (2 * Math.PI * i) / segments;
      positions.push(r * Math.sin(theta), 0, r * Math.cos(theta));
      fade.push(fadeAt(r, radius));
    }
  }
  const vertex = (ring: number, i: number) =>
    1 + ring * segments + (i % segments);
  const indices: number[] = [];
  for (let i = 0; i < segments; i += 1) {
    indices.push(0, vertex(0, i), vertex(0, i + 1));
    for (let ring = 1; ring < rings.length; ring += 1) {
      const [a, b] = [vertex(ring - 1, i), vertex(ring - 1, i + 1)];
      const [c, d] = [vertex(ring, i), vertex(ring, i + 1)];
      indices.push(a, c, d, a, d, b);
    }
  }
  return {
    positions: new Float32Array(positions),
    indices,
    fade: new Float32Array(fade),
  };
}

/**
 * x나 z가 `step`의 배수인 직선을 원 안으로 자른 선분. 점 둘이 선분 하나다. 흐림이 선을 따라 변하도록
 * `step`마다 나눈다. 원에 한 점으로 닿기만 하는 직선은 넣지 않는다.
 */
export function floorGrid(
  radius: number,
  step: number,
): { positions: Float32Array; fade: Float32Array } {
  positive(radius, "바닥의 반지름");
  positive(step, "격자의 간격");
  const last = Math.ceil(radius / step) - 1;
  const positions: number[] = [];
  const fade: number[] = [];
  const push = (x: number, z: number) => {
    positions.push(x, 0, z);
    fade.push(fadeAt(Math.hypot(x, z), radius));
  };
  for (let k = -last; k <= last; k += 1) {
    const offset = k * step;
    // 원이 이 직선을 자르는 반 길이
    const half = Math.sqrt(radius * radius - offset * offset);
    const inner = Math.ceil(half / step) - 1;
    const stops = [
      -half,
      ...Array.from({ length: 2 * inner + 1 }, (_, i) => (i - inner) * step),
      half,
    ];
    for (let i = 1; i < stops.length; i += 1) {
      const [from, to] = [stops[i - 1], stops[i]];
      // x가 일정한 직선과 z가 일정한 직선
      push(offset, from);
      push(offset, to);
      push(from, offset);
      push(to, offset);
    }
  }
  return {
    positions: new Float32Array(positions),
    fade: new Float32Array(fade),
  };
}
