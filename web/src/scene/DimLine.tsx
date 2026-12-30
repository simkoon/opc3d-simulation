// 물체에 붙인 치수선(D-31, 02.1-UI-SPEC "Scale Ladder"). 재려는 두 점에서 보조선을 `offset`만큼 빼고,
// 그 끝을 잇는 선과 양끝의 짧은 눈금을 한 선으로 긋는다. 라벨은 DOM이고 선의 가운데에 선다.
//
// 선의 객체, 형상, 재질은 한 번만 만든다. 점의 수가 늘 같아 값이 바뀌면 버퍼의 내용만 고친다. drei의
// `Line`은 점의 배열이 새것이면 형상을 새로 만들고 재질까지 버려, 끄는 동안 셰이더를 다시 컴파일한다
// (T-02.1-42). 부르는 쪽은 렌더마다 새 객체를 주므로 메모는 쓰는 수로 한다.

import { useThree } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo } from "react";
import type { InterleavedBufferAttribute } from "three";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";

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

/** 점 둘이 선분 하나다: 치수선, 눈금 둘, 보조선 둘. */
function segmentPoints({ from, to, offset }: Dimension, tick: number) {
  const k = tick / Math.hypot(...offset);
  const a = plus(from, offset);
  const b = plus(to, offset);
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
  ].flat();
}

/** 선분 다섯의 두 끝 */
const VALUES = 30;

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
  const invalidate = useThree((s) => s.invalidate);
  const line = useMemo(
    () =>
      new LineSegments2(
        new LineSegmentsGeometry().setPositions(new Float32Array(VALUES)),
        new LineMaterial({ linewidth: 1 }),
      ),
    [],
  );
  useEffect(
    () => () => {
      line.geometry.dispose();
      line.material.dispose();
    },
    [line],
  );

  useLayoutEffect(() => {
    line.material.color.set(color);
    invalidate();
  }, [line, color, invalidate]);

  // 같은 값이면 같은 글자라 버퍼를 다시 올리지 않는다.
  const points = segmentPoints(dimension, tick).join();
  useLayoutEffect(() => {
    const { data } = line.geometry.getAttribute(
      "instanceStart",
    ) as InterleavedBufferAttribute;
    (data.array as Float32Array).set(points.split(",").map(Number));
    data.needsUpdate = true;
    line.geometry.computeBoundingBox();
    line.geometry.computeBoundingSphere();
    invalidate();
  }, [line, points, invalidate]);

  return <primitive object={line} dispose={null} />;
}
