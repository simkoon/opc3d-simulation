// 장면에 그릴 회절 차수의 선택과 선분, 퓨필 면의 광원 윤곽(D-28, D-42 L8, 02.1-UI-SPEC "빛"). 선은 회절
// 차수의 중심 방향이고 각도는 과장한 것이다. 비스듬한 조명의 점 하나하나를 긋지 않는다. 방향 (x, y)와 통과
// 비율은 코어가 준 값이고, 윤곽은 코어의 광원 모양(`SourceArc`)을 그 자리에 옮긴 것이다. 여기서는 고르고
// 자리를 옮기기만 한다. three를 가져오지 않는다.

import type { SourceArc } from "../compute/types";
import {
  imagedOrders,
  type OrderMark,
  outerRadius,
  type PassState,
  passState,
  readOrders,
} from "../render/pupil";
import type { Point3 } from "./parts";
import { sourceOutlines } from "./source";

/** 그리는 차수의 최대 수와 방향 사인의 한계. 나머지는 퓨필 뷰가 보인다(T-02.1-46). */
export const MAX_ORDERS = 25;
export const ORDER_LIMIT = 1.8;
/** 막힌 차수의 가로 막대의 반 길이(장면 단위) */
export const BAR_HALF = 0.022;

export interface SceneOrder {
  x: number;
  y: number;
  state: PassState;
}

export type OrderSymbol = "dot" | "ring-dot" | "ring";

const SYMBOLS: Record<PassState, OrderSymbol> = {
  full: "dot",
  partial: "ring-dot",
  blocked: "ring",
};

/** 중심에서 가까운 것부터 `MAX_ORDERS`개. 거리가 같으면 입력 순서다. */
function nearest(flat: Float32Array): OrderMark[] {
  return readOrders(flat)
    .filter((o) => Math.hypot(o.x, o.y) <= ORDER_LIMIT)
    .sort((a, b) => Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y))
    .slice(0, MAX_ORDERS);
}

const sceneOrder = ({ x, y, pass }: OrderMark): SceneOrder => ({
  x,
  y,
  state: passState(pass),
});

export function selectOrders(flat: Float32Array): SceneOrder[] {
  return nearest(flat).map(sceneOrder);
}

/**
 * 3D가 그리는 차수를 광원의 윤곽을 그리는 것(`images`)과 기호를 남기는 것(`dots`)으로 가른다. 윤곽을 그릴
 * 차수는 2D의 퓨필 그림과 같은 `imagedOrders`가 코어의 모든 차수에서 고른다. 광원의 상이 겹치면 0차(또는
 * 0차와 ±1차)뿐이라 나머지에는 기호가 남는다. 그리는 차수마다 퓨필 면의 표시가 하나다(T-02.1-74).
 */
export function orderMarks(
  { orders, spacing }: { orders: Float32Array; spacing: number },
  arcs: SourceArc[],
): { images: SceneOrder[]; dots: SceneOrder[] } {
  const number = ({ m, n }: OrderMark) => `${m},${n}`;
  const chosen = new Set(
    imagedOrders(readOrders(orders), spacing, outerRadius(arcs)).map(number),
  );
  const images: SceneOrder[] = [];
  const dots: SceneOrder[] = [];
  for (const mark of nearest(orders)) {
    (chosen.has(number(mark)) ? images : dots).push(sceneOrder(mark));
  }
  return { images, dots };
}

/** 퓨필 면에서 중심까지의 거리 `r`의 구역: 조리개 안, 조리개 밖의 경통 안, 경통 밖 */
export type PupilZone = "pass" | "dim" | "none";

export function pupilZone(
  r: number,
  aperture: number,
  barrel: number,
): PupilZone {
  if (r <= aperture) return "pass";
  return r <= barrel ? "dim" : "none";
}

export interface OrderGeometry {
  /** 차수가 갈라지는 점과 다시 모이는 점 */
  reticle: Readonly<Point3>;
  wafer: Readonly<Point3>;
  apertureCenter: Readonly<Point3>;
  /** NA가 `naMax`일 때의 조리개 반지름. 조리개 고리와 같은 배율이다. */
  apertureMaxRadius: number;
  naMax: number;
}

/** 선분 배열은 점 쌍을 이어 붙인 좌표 목록이다. */
export interface OrderDrawing {
  solid: number[];
  thin: number[];
  dashed: number[];
  bars: number[];
  symbols: { position: Point3; kind: OrderSymbol }[];
}

export function orderSegments(
  orders: readonly SceneOrder[],
  {
    reticle,
    wafer,
    apertureCenter: [cx, cy, cz],
    apertureMaxRadius,
    naMax,
  }: OrderGeometry,
): OrderDrawing {
  const k = apertureMaxRadius / naMax;
  const out: OrderDrawing = {
    solid: [],
    thin: [],
    dashed: [],
    bars: [],
    symbols: [],
  };
  for (const { x, y, state } of orders) {
    // 웨이퍼 +y는 뒤쪽(-z)이다(coords.ts).
    const at: Point3 = [cx + x * k, cy, cz - y * k];
    out.symbols.push({ position: at, kind: SYMBOLS[state] });
    if (state === "blocked") {
      out.dashed.push(...reticle, ...at);
      out.bars.push(at[0] - BAR_HALF, at[1], at[2]);
      out.bars.push(at[0] + BAR_HALF, at[1], at[2]);
      continue;
    }
    out.solid.push(...reticle, ...at);
    (state === "full" ? out.solid : out.thin).push(...at, ...wafer);
  }
  return out;
}

/**
 * 차수마다의 광원 윤곽을 선분(점 쌍)의 좌표 목록으로. 조명계의 광원 원판과 같은 `sourceOutlines`의 고리를
 * 조리개 고리의 배율로 만들어 차수의 자리로 옮긴다. 어느 고리나 닫고, 고리의 선분은 이어져 있다.
 */
export function orderOutlines(
  orders: readonly SceneOrder[],
  arcs: readonly SourceArc[],
  {
    apertureCenter: [cx, cy, cz],
    apertureMaxRadius,
    naMax,
  }: Pick<OrderGeometry, "apertureCenter" | "apertureMaxRadius" | "naMax">,
  stepDeg?: number,
): number[] {
  const k = apertureMaxRadius / naMax;
  const rings = sourceOutlines(arcs, k, stepDeg).flatMap(({ outer, hole }) =>
    hole ? [outer, hole] : [outer],
  );
  const out: number[] = [];
  for (const { x, y } of orders) {
    for (const ring of rings) {
      for (let i = 0; i < ring.length; i++) {
        for (const [u, v] of [ring[i], ring[(i + 1) % ring.length]]) {
          // 웨이퍼 +y는 뒤쪽(-z)이다(coords.ts).
          out.push(cx + x * k + u, cy, cz - y * k - v);
        }
      }
    }
  }
  return out;
}

/** 꺾이는 곳의 모서리가 폭의 몇 배까지 뻗는가의 한계. 뾰족한 부채꼴의 끝이 길게 튀지 않게 한다. */
const MITER_LIMIT = 2.5;

/** 점 (x, z)의 닫힌 고리 하나를 띠의 삼각형으로 `out`에 더한다. */
function ringBand(
  ring: readonly [number, number][],
  y: number,
  half: number,
  out: number[],
): void {
  const n = ring.length;
  /** 선분 i(점 i에서 다음 점)의 왼쪽 법선 */
  const normals = ring.map(([ax, az], i) => {
    const [bx, bz] = ring[(i + 1) % n];
    const length = Math.hypot(bx - ax, bz - az) || 1;
    return [-(bz - az) / length, (bx - ax) / length];
  });
  /** 점 i의 모서리: 이웃 두 법선의 가운데 방향으로, 띠의 폭이 유지되는 길이 */
  const offsets = ring.map((_, i) => {
    const [px, pz] = normals[(i + n - 1) % n];
    const [qx, qz] = normals[i];
    const length = Math.hypot(px + qx, pz + qz) || 1;
    const [mx, mz] = [(px + qx) / length, (pz + qz) / length];
    const reach = half / Math.max(mx * qx + mz * qz, 1 / MITER_LIMIT);
    return [mx * reach, mz * reach];
  });
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const corner = (k: number, side: number) => [
      ring[k][0] + side * offsets[k][0],
      y,
      ring[k][1] + side * offsets[k][1],
    ];
    const [a, b] = [corner(i, 1), corner(i, -1)];
    const [c, d] = [corner(j, 1), corner(j, -1)];
    out.push(...a, ...b, ...c, ...c, ...b, ...d);
  }
}

/**
 * `orderOutlines`의 윤곽을 퓨필 면에 누운 폭 `width`의 띠로. 삼각형의 좌표 목록이다(선분마다 두 개). GL의
 * 기본 선은 1px뿐이라 렌즈 정거장의 비스듬한 시선에서 읽히지 않는다. 이웃 선분은 모서리의 점을 함께 써서
 * 겹치지 않는다. 겹치면 반투명한 구역에서 구슬처럼 보인다.
 */
export function outlineBands(
  segments: readonly number[],
  width: number,
): number[] {
  const out: number[] = [];
  let ring: [number, number][] = [];
  for (let i = 0; i < segments.length; i += 6) {
    ring.push([segments[i], segments[i + 2]]);
    // 선분의 끝이 고리의 첫 점이면 고리 하나가 끝난다. 같은 수를 되풀이한 것이라 값이 꼭 같다.
    const [x, z] = ring[0];
    if (segments[i + 3] === x && segments[i + 5] === z) {
      ringBand(ring, segments[i + 1], width / 2, out);
      ring = [];
    }
  }
  return out;
}
