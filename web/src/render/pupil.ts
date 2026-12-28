// 퓨필 뷰의 순수한 그리기 계산(C-15). 차수의 위치와 통과 비율은 코어가 센 것을 읽기만 한다.
// 여기서 하는 것은 픽셀로 옮기는 일과 무엇을 어떤 모양으로 그릴지 고르는 일뿐이다.

import type { SourceArc } from "../compute/types";

/** 방향 사인 1당 px */
export const PX_PER_UNIT = 48;
/** 그림의 크기(px) */
export const PICTURE = { width: 317, height: 196 } as const;
/** 원점의 자리(px). 317 x 197 스펙트럼 표본의 가운데 표본의 중심이다. */
export const ORIGIN = { x: 317 / 2, y: 197 / 2 } as const;
/** 차수 간격이 이보다 좁으면(px) 점을 작게 그리고 상태마다 묶는다. */
const SMALL_DOT_SPACING_PX = 12;
/** orders 줄에 적는 묶음의 수 */
const GROUPS = 4;
/** `orders` 배열의 한 차수: [m, n, x, y, amplitude, pass] */
const STRIDE = 6;

export interface OrderMark {
  m: number;
  n: number;
  x: number;
  y: number;
  pass: number;
}

export type PassState = "full" | "partial" | "blocked";

export function readOrders(flat: Float32Array): OrderMark[] {
  return Array.from({ length: flat.length / STRIDE }, (_, i) => {
    const [m, n, x, y, , pass] = flat.subarray(STRIDE * i, STRIDE * (i + 1));
    return { m, n, x, y, pass };
  });
}

/** 코어는 모두 지나거나 모두 막힌 차수를 정확히 1과 0으로 준다(C-15). */
export function passState(pass: number): PassState {
  if (pass === 1) return "full";
  return pass === 0 ? "blocked" : "partial";
}

/** 방향 사인 좌표를 그림의 px로. +y가 위다. */
export function toPicture(x: number, y: number): { x: number; y: number } {
  return {
    x: ORIGIN.x + PX_PER_UNIT * x,
    y: ORIGIN.y - PX_PER_UNIT * y,
  };
}

export function outerRadius(arcs: SourceArc[]): number {
  return Math.max(0, ...arcs.map((a) => a.r_out));
}

/** 이웃 차수의 광원 상이 겹치는가. 겹치면 상은 0차에만 그린다. */
export function imagesOverlap(spacing: number, outer: number): boolean {
  return spacing < 2 * outer;
}

export function smallDots(spacing: number): boolean {
  return spacing * PX_PER_UNIT < SMALL_DOT_SPACING_PX;
}

/** y 방향 차수가 있는가(콘택 격자) */
export function isGrid(marks: OrderMark[]): boolean {
  return marks.some((o) => o.n !== 0);
}

/** 0차 말고는 통과하는 빛이 없는가 */
export function onlyZero(marks: OrderMark[]): boolean {
  return marks.every((o) => (o.m === 0 && o.n === 0) || o.pass === 0);
}

/**
 * |m|, |n|이 같은 차수를 한 묶음으로 보고 가까운 것부터 넷. 대칭인 광원에서는 묶음 안의 비율이
 * 같아 하나를 대표로 쓴다.
 */
export function nearestGroups(
  marks: OrderMark[],
): { m: number; n: number; pass: number }[] {
  const groups = new Map<string, { m: number; n: number; pass: number }>();
  for (const o of marks) {
    const m = Math.abs(o.m);
    const n = Math.abs(o.n);
    if (!groups.has(`${m},${n}`))
      groups.set(`${m},${n}`, { m, n, pass: o.pass });
  }
  return [...groups.values()]
    .sort((a, b) => a.m ** 2 + a.n ** 2 - (b.m ** 2 + b.n ** 2) || a.n - b.n)
    .slice(0, GROUPS);
}

/** 중심 (x, y), 반지름 r(px)인 원의 경로. 점 여럿을 path 하나에 이어 붙인다. */
export function discPath(x: number, y: number, r: number): string {
  return `M${x - r},${y}a${r},${r} 0 1 0 ${2 * r},0a${r},${r} 0 1 0 ${-2 * r},0Z`;
}

/** 같은 원의 아래 절반. 일부만 통과하는 작은 점을 반만 채운다. */
export function halfDiscPath(x: number, y: number, r: number): string {
  return `M${x - r},${y}a${r},${r} 0 0 0 ${2 * r},0Z`;
}

/** 반지름 r, 각도 deg(+x에서 반시계)인 점의 px 좌표. 화면의 y는 아래가 +다. */
function at(r: number, deg: number): string {
  const rad = (deg * Math.PI) / 180;
  // 1e-15 같은 남은 값이 "-0"으로 적히지 않게 반올림하고 0을 더한다.
  const px = (v: number) => Math.round(v * PX_PER_UNIT * 1000) / 1000 + 0;
  return `${px(r * Math.cos(rad))},${px(-r * Math.sin(rad))}`;
}

/** `from`에서 `span`도를 도는 반지름 r의 호. SVG의 호는 반 바퀴씩 나눠야 원을 닫는다. */
function arcTo(r: number, from: number, span: number): string {
  const size = r * PX_PER_UNIT;
  const sweep = span > 0 ? 0 : 1;
  const large = Math.abs(span) > 180 ? 1 : 0;
  return `A${size},${size} 0 ${large} ${sweep} ${at(r, from + span)}`;
}

/** 광원 조각 하나의 경로. 원점은 조각의 중심이다. 안쪽 구멍은 반대 방향으로 돈다. */
export function sectorPath({
  r_in,
  r_out,
  start_deg,
  span_deg,
}: SourceArc): string {
  const circle = (r: number, turn: number) =>
    `M${at(r, start_deg)}${arcTo(r, start_deg, turn)}${arcTo(r, start_deg + turn, turn)}Z`;
  if (span_deg >= 360) {
    return circle(r_out, 180) + (r_in > 0 ? circle(r_in, -180) : "");
  }
  const end = start_deg + span_deg;
  const inner =
    r_in > 0
      ? `L${at(r_in, end)}${arcTo(r_in, end, -span_deg)}`
      : `L${at(0, 0)}`;
  return `M${at(r_out, start_deg)}${arcTo(r_out, start_deg, span_deg)}${inner}Z`;
}

/**
 * 스펙트럼 크기를 canvas의 RGBA로. 흰색이고 크기는 불투명도다. 0행은 -y라 canvas의 마지막 행이다.
 */
export function spectrumPixels(
  magnitude: Float32Array,
  nx: number,
  ny: number,
): Uint8ClampedArray<ArrayBuffer> {
  const pixels = new Uint8ClampedArray(4 * nx * ny);
  for (let iy = 0; iy < ny; iy++) {
    for (let ix = 0; ix < nx; ix++) {
      const p = 4 * ((ny - 1 - iy) * nx + ix);
      pixels.fill(255, p, p + 3);
      pixels[p + 3] = Math.round(magnitude[iy * nx + ix] * 255);
    }
  }
  return pixels;
}
