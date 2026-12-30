// 조명계의 광원 원판(D-28, SCN-02). 코어가 준 광원의 부채꼴(환형, 다이폴 등)을 퓨필 뷰와 같은 좌표로
// 원판 위에 그리고 σ = 1의 원을 두른다. 조명 없는 고정 색이라 색과 밝기는 세기를 말하지 않는다.

import { useEffect, useMemo } from "react";
import {
  BufferGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Shape,
  ShapeGeometry,
  Vector2,
} from "three";
import type { PupilData } from "../../compute/types";
import { sourceCenter, sourceRadius } from "../parts";
import { sourceOutlines, sourceToScene } from "../source";
import { NOT_COMPUTED_OPACITY, type SceneColors } from "../tokens";

const CIRCLE_SEGMENTS = 72;

/** 광원 조각들을 원판 중심에 놓인 수평면 하나로 */
function discGeometry(pupil: PupilData): BufferGeometry {
  const points = (ring: [number, number][]) =>
    ring.map(([x, y]) => new Vector2(x, y));
  const shapes = sourceOutlines(pupil.source, sourceRadius / pupil.na).map(
    ({ outer, hole }) => {
      const shape = new Shape(points(outer));
      if (hole) shape.holes.push(new Shape(points(hole)));
      return shape;
    },
  );
  const geometry = new ShapeGeometry(shapes);
  const position = geometry.getAttribute("position");
  for (let i = 0; i < position.count; i++) {
    position.setXYZ(i, ...sourceToScene(position.getX(i), position.getY(i)));
  }
  return geometry;
}

/** σ = 1의 원 */
function unitCircle(): BufferGeometry {
  const points: number[] = [];
  for (let i = 0; i < CIRCLE_SEGMENTS; i++) {
    const rad = (2 * Math.PI * i) / CIRCLE_SEGMENTS;
    points.push(
      ...sourceToScene(
        sourceRadius * Math.cos(rad),
        sourceRadius * Math.sin(rad),
      ),
    );
  }
  return new BufferGeometry().setAttribute(
    "position",
    new Float32BufferAttribute(points, 3),
  );
}

export function SourceDisc({
  pupil,
  colors,
  dimmed = false,
}: {
  pupil: PupilData;
  colors: SceneColors;
  /** 계산되지 않음. 광원의 조각만 흐려지고 σ = 1의 원은 그대로다. */
  dimmed?: boolean;
}) {
  const disc = useMemo(() => discGeometry(pupil), [pupil]);
  useEffect(() => () => disc.dispose(), [disc]);
  const circle = useMemo(unitCircle, []);
  useEffect(() => () => circle.dispose(), [circle]);
  return (
    <group position={sourceCenter}>
      {/* `geometry`로 넘긴 형상은 R3F가 버리지 않는다. `dispose={null}`은 두지 않는다: 자식 재질에
          물려져 재질이 남는다. */}
      <mesh geometry={disc}>
        <meshBasicMaterial
          key={String(dimmed)}
          transparent={dimmed}
          opacity={dimmed ? NOT_COMPUTED_OPACITY : 1}
          color={colors.beam}
          side={DoubleSide}
          toneMapped={false}
        />
      </mesh>
      <lineLoop geometry={circle}>
        <lineBasicMaterial color={colors["scene-edge"]} toneMapped={false} />
      </lineLoop>
    </group>
  );
}
