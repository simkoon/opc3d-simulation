// 물체에 붙인 치수선(D-31, 02.1-UI-SPEC "Scale Ladder"). 재려는 두 점에서 보조선을 `offset`만큼 빼고,
// 그 끝을 잇는 선과 양끝의 짧은 눈금을 한 선으로 긋는다. 라벨은 DOM이고 선의 가운데에 선다.

import { Line } from "@react-three/drei";
import { useMemo } from "react";

export type Point = [number, number, number];

export interface Dimension {
  /** 라벨의 id. DOM 라벨의 testid와 같다. */
  id: string;
  from: Point;
  to: Point;
  /** 물체에서 치수선까지 */
  offset: Point;
}

/** `a + k * b` */
const plus = (a: Point, b: Point, k = 1): Point => [
  a[0] + k * b[0],
  a[1] + k * b[1],
  a[2] + k * b[2],
];

/** 라벨이 서는 곳 */
export function labelPoint({ from, to, offset }: Dimension): Point {
  return plus(
    [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2, (from[2] + to[2]) / 2],
    offset,
  );
}

export function DimLine({
  dimension,
  tick,
  color,
}: {
  dimension: Dimension;
  /** 눈금의 반 길이(장면 단위) */
  tick: number;
  color: string;
}) {
  const points = useMemo(() => {
    const { from, to, offset } = dimension;
    const k = tick / Math.hypot(...offset);
    const a = plus(from, offset);
    const b = plus(to, offset);
    // 점 둘이 선분 하나다: 치수선, 눈금 둘, 보조선 둘.
    return [
      a,
      b,
      plus(a, offset, -k),
      plus(a, offset, k),
      plus(b, offset, -k),
      plus(b, offset, k),
      from,
      a,
      to,
      b,
    ];
  }, [dimension, tick]);
  return <Line points={points} segments color={color} lineWidth={1} />;
}
