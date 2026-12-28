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
/** 차수 이름을 0차 밖의 것에도 적으려면 필요한 간격(px). 좁으면 글자가 겹친다. */
const LABEL_SPACING_PX = 32;
/** orders 줄에 적는 묶음의 수 */
const GROUPS = 4;
/** 광원 조각을 화면에 그리는 최소 두께(px). 그림의 하한일 뿐이고 통과 비율은 코어가 센 값이다. */
export const MIN_SOURCE_PX = 1.5;
/** 겹친 상의 윤곽을 채움 위에 다시 긋는 조각의 최소 폭(px). 바탕색 테두리 3px이 양쪽 1.5px을 덮는다. */
const OUTLINE_SOURCE_PX = 4.5;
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

/**
 * 광원의 상을 그리는 차수. 상이 겹치지 않으면 모두다. 겹치면 0차에만 그리되, 라인 패턴에서 ±1차의
 * 이름이 보이는 간격이면 ±1차에도 그린다. 그 차수의 통과 비율이 어디서 나오는지 보이려는 것이다.
 * 겹칠 때는 0차가 맨 앞이다.
 */
export function imagedOrders(
  marks: OrderMark[],
  spacing: number,
  outer: number,
): OrderMark[] {
  if (!imagesOverlap(spacing, outer)) return marks;
  const zero = { m: 0, n: 0, x: 0, y: 0, pass: 1 };
  if (isGrid(marks) || spacing * PX_PER_UNIT < LABEL_SPACING_PX) return [zero];
  return [zero, ...marks.filter((o) => Math.abs(o.m) === 1)];
}

/** 상을 그리지 않은 차수 가운데 빛이 렌즈에 들어오는 것이 있는가 */
export function hasUndrawnLight(
  marks: OrderMark[],
  images: OrderMark[],
): boolean {
  return marks.some(
    (o) =>
      (o.m !== 0 || o.n !== 0) &&
      o.pass > 0 &&
      !images.some((i) => i.m === o.m && i.n === o.n),
  );
}

/** 글자나 점이 차지하는 상자(px) */
interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** 12px 글자를 브라우저에서 잰 크기. 글꼴이 다른 환경을 위해 폭에 2px의 여유를 둔다. */
const NAME_WIDTH = { zero: 20, other: 28 };
const NA_WIDTH = 47;
/** 상자의 높이와, 상자 가운데에서 글자 기준선까지의 거리 */
const NAME_HEIGHT = 15;
const BASELINE = 4;
/** 원의 선(2px)에서 글자가 떨어져야 하는 거리 */
const RING_CLEAR = 2;
/** 지름 8px 점의 반지름 */
const DOT_RADIUS = 4;

function textBox(x: number, baseline: number, width: number): Box {
  const top = baseline - BASELINE - NAME_HEIGHT / 2 - 0.5;
  return {
    left: x - width / 2,
    right: x + width / 2,
    top,
    bottom: top + NAME_HEIGHT,
  };
}

const meet = (a: Box, b: Box) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

const insidePicture = (b: Box) =>
  b.left >= 0 &&
  b.right <= PICTURE.width &&
  b.top >= 0 &&
  b.bottom <= PICTURE.height;

/** 반지름 r인 NA 원의 선이 상자를 지나지 않는가. 상자가 통째로 안이거나 밖이다. */
function clearOfCircle(b: Box, r: number): boolean {
  const near = Math.hypot(
    Math.max(b.left - ORIGIN.x, 0, ORIGIN.x - b.right),
    Math.max(b.top - ORIGIN.y, 0, ORIGIN.y - b.bottom),
  );
  const far = Math.hypot(
    Math.max(ORIGIN.x - b.left, b.right - ORIGIN.x),
    Math.max(ORIGIN.y - b.top, b.bottom - ORIGIN.y),
  );
  return near >= r + RING_CLEAR || far <= r - RING_CLEAR;
}

/** 바깥으로 더 밀어 보는 거리(px) */
const PUSHES = [2, 4, 6, 8, 10, 12, 14, 16, 18, 20];

/**
 * 점 가운데에서 글자 기준선까지의 옮김 후보. 앞의 것이 먼저다: 점의 바깥쪽, 옆, 안쪽, 대각, 그리고
 * 원의 선이 점 바로 곁을 지날 때 쓰는 바깥쪽으로 더 민 자리. (ux, uy)는 0차에서 그 차수로 가는
 * 화면 방향이다(아래가 +y).
 */
function offsets(ux: number, uy: number): [number, number][] {
  const side = DOT_RADIUS + 2 + NAME_WIDTH.other / 2;
  const below = 16;
  const above = -8;
  const middle = BASELINE;
  if (ux !== 0) {
    return [
      [ux * side, middle],
      [0, below],
      [0, above],
      [-ux * side, middle],
      [ux * side, below],
      [ux * side, above],
      [-ux * side, below],
      [-ux * side, above],
      ...PUSHES.flatMap((k): [number, number][] => [
        [ux * (side + k), middle],
        [ux * (side + k), below],
        [ux * (side + k), above],
      ]),
    ];
  }
  const outer = uy > 0 ? below : above;
  const inner = uy > 0 ? above : below;
  return [
    [0, outer],
    [side, middle],
    [-side, middle],
    [0, inner],
    [side, outer],
    [-side, outer],
    [side, inner],
    [-side, inner],
    ...PUSHES.flatMap((k): [number, number][] => [
      [0, outer + uy * k],
      [side, outer + uy * k],
      [-side, outer + uy * k],
    ]),
  ];
}

/**
 * 차수 이름의 자리(글자 가운데의 x와 기준선 y). 0차는 점 아래이고, ±1차는 점의 바깥쪽이 먼저이며
 * NA 원, 다른 점, 다른 글자에 걸리면 다음 후보로 옮긴다. 점이 그림 밖인 차수는 이름도 적지 않는다.
 */
export function placeNames(
  marks: OrderMark[],
  spacing: number,
  na: number,
): { mark: OrderMark; x: number; y: number }[] {
  const reach = spacing * PX_PER_UNIT < LABEL_SPACING_PX ? 0 : 1;
  const r = na * PX_PER_UNIT;
  const dotOf = (o: OrderMark): Box => {
    const p = toPicture(o.x, o.y);
    return {
      left: p.x - DOT_RADIUS,
      right: p.x + DOT_RADIUS,
      top: p.y - DOT_RADIUS,
      bottom: p.y + DOT_RADIUS,
    };
  };
  const dots = marks.map(dotOf);
  // 원의 오른쪽 아래에 있는 "NA 1.35"
  const naLeft = ORIGIN.x + r * Math.SQRT1_2 + 4;
  const naText = textBox(
    naLeft + NA_WIDTH / 2,
    ORIGIN.y + r * Math.SQRT1_2 + 12,
    NA_WIDTH,
  );
  const taken: Box[] = [naText];
  const names: { mark: OrderMark; x: number; y: number }[] = [];
  // 0차가 먼저 자리를 잡는다.
  const named = marks
    .filter((o) => Math.abs(o.m) + Math.abs(o.n) <= reach)
    .sort((a, b) => Math.abs(a.m + a.n) - Math.abs(b.m + b.n));
  const namedDots = named.map(dotOf);
  for (const mark of named) {
    const p = toPicture(mark.x, mark.y);
    if (p.x < 0 || p.x > PICTURE.width || p.y < 0 || p.y > PICTURE.height) {
      continue;
    }
    const zero = mark.m === 0 && mark.n === 0;
    const width = zero ? NAME_WIDTH.zero : NAME_WIDTH.other;
    const candidates: [number, number][] = zero
      ? [[0, 16]]
      : offsets(Math.sign(mark.m), -Math.sign(mark.n));
    const at = ([dx, dy]: [number, number]) =>
      textBox(p.x + dx, p.y + dy, width);
    const free = (avoid: Box[]) =>
      candidates.find((c) => {
        const b = at(c);
        return (
          insidePicture(b) &&
          clearOfCircle(b, r) &&
          !taken.some((other) => meet(b, other)) &&
          !avoid.some((dot) => meet(b, dot))
        );
      });
    // 간격이 좁고 원이 점 곁을 지나면 모든 점을 피할 자리가 없다. 그때는 이름이 없는 높은 차수의 점
    // 위에 적는다. 원, 다른 글자, 이름이 있는 점은 그래도 피한다.
    const [dx, dy] = free(dots) ?? free(namedDots) ?? candidates[0];
    taken.push(at([dx, dy]));
    names.push({ mark, x: p.x + dx, y: p.y + dy });
  }
  return names;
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

/** 조각에서 가장 좁은 폭(px). 고리의 두께이고, 극이면 가운데 반지름의 호 길이와 견주어 좁은 쪽이다. */
export function sectorWidthPx({ r_in, r_out, span_deg }: SourceArc): number {
  const radial = (r_out - r_in) * PX_PER_UNIT;
  if (span_deg >= 360) return radial;
  const rad = (span_deg * Math.PI) / 180;
  return Math.min(radial, ((r_in + r_out) / 2) * rad * PX_PER_UNIT);
}

/** 좁은 조각의 채움에 더하는 같은 색 선의 굵기(px). 선은 경계의 양쪽으로 반씩 늘린다. */
export function minStrokePx(arc: SourceArc): number {
  return Math.max(0, MIN_SOURCE_PX - sectorWidthPx(arc));
}

export function outlinesFit(arcs: SourceArc[]): boolean {
  return arcs.every((a) => sectorWidthPx(a) >= OUTLINE_SOURCE_PX);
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
