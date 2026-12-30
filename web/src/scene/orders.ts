// 장면에 그릴 회절 차수의 선택과 선분(D-28, 02.1-UI-SPEC "빛"). 선은 회절 차수의 중심 방향이고 각도는
// 과장한 것이다. 비스듬한 조명의 점 하나하나를 긋지 않는다. 방향 (x, y)와 통과 비율은 코어가 준 값이고
// 여기서는 고르고 자리를 옮기기만 한다. three를 가져오지 않는다.

import { type PassState, passState, readOrders } from "../render/pupil";
import type { Point3 } from "./parts";

/** 그리는 차수의 최대 수와 방향 사인의 한계. 나머지는 퓨필 뷰가 보인다(T-02.1-46). */
export const MAX_ORDERS = 25;
export const ORDER_LIMIT = 1.8;
/** 막힌 차수의 가로 막대의 반 길이(장면 단위) */
export const BAR_HALF = 0.018;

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
export function selectOrders(flat: Float32Array): SceneOrder[] {
  return readOrders(flat)
    .filter((o) => Math.hypot(o.x, o.y) <= ORDER_LIMIT)
    .sort((a, b) => Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y))
    .slice(0, MAX_ORDERS)
    .map(({ x, y, pass }) => ({ x, y, state: passState(pass) }));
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
