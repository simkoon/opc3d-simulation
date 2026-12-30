// 장비 단계(1 = 1 m): 컷어웨이 스캐너의 개념 모델(SCN-01, D-28, D-30). 형상은 parts.ts의 것이고 여기는
// 재질을 입히고 모서리선, 바닥 평판, 치수선을 더한다. 재질은 역할마다 하나를 나눠 쓴다.

import { useFrame } from "@react-three/fiber";
import { type RefObject, useEffect, useMemo, useRef } from "react";
import {
  LineBasicMaterial,
  type Material,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
} from "three";
import { BeamPath } from "../BeamPath";
import { type Dimension, DimLine, labelPoint } from "../DimLine";
import {
  FLOOR_SIZE_M,
  FLOOR_X_M,
  PARTS,
  RETICLE_SIDE_MM,
  WAFER_DIAMETER_MM,
} from "../dimensions";
import { Environment } from "../Environment";
import type { Anchor } from "../LabelProjector";
import {
  buildParts,
  type FaceRole,
  type PartGeometry,
  reticlePatternRect,
  waferPatternRect,
} from "../parts";
import { GLASS_OPACITY, type SceneColors, WATER_OPACITY } from "../tokens";

/** 면이 모서리선 뒤로 조금 물러난다. 겹치는 선이 깜빡이지 않는다. */
const BEHIND_LINES = {
  polygonOffset: true,
  polygonOffsetFactor: 1,
  polygonOffsetUnits: 1,
} as const;

function materials(colors: SceneColors) {
  const solid = (color: string, metalness: number, roughness: number) =>
    new MeshStandardMaterial({
      color,
      metalness,
      roughness,
      ...BEHIND_LINES,
    });
  const clear = { transparent: true, depthWrite: false } as const;
  const face: Record<FaceRole, Material> = {
    body: solid(colors["scene-body"], 0.6, 0.45),
    "body-dim": solid(colors["scene-body-dim"], 0.6, 0.55),
    glass: new MeshPhysicalMaterial({
      color: colors["scene-glass"],
      metalness: 0,
      roughness: 0.05,
      // 환경이 옅은 유리에도 비치게 하는 값. 굴절(transmission)은 그리지 않는다.
      specularIntensity: 1,
      opacity: GLASS_OPACITY,
      ...clear,
    }),
    water: new MeshStandardMaterial({
      color: colors["scene-water"],
      metalness: 0.1,
      roughness: 0.15,
      opacity: WATER_OPACITY,
      ...clear,
    }),
    wafer: solid(colors["scene-wafer"], 0.75, 0.18),
  };
  const edge = new LineBasicMaterial({
    color: colors["scene-edge"],
    toneMapped: false,
  });
  // 바닥은 조명 없이 어둡게 둔다. 장비보다 밝으면 장비가 묻힌다.
  const floor = new MeshBasicMaterial({
    color: colors["scene-body-dim"],
    toneMapped: false,
  });
  return { face, edge, floor };
}

// 치수선은 무늬 자리의 높이(판과 원판의 윗면 바로 위)에 긋는다.
const [, PLATE_Y] = reticlePatternRect.center;
const [, WAFER_Y] = waferPatternRect.center;
const HALF_PLATE = RETICLE_SIDE_MM / 2000;
const HALF_WAFER = WAFER_DIAMETER_MM / 2000;

/** 웨이퍼 지름. 원판의 오른쪽으로 뽑는다. 보조선은 원의 접선이라 원판을 가로지르지 않는다. */
const WAFER_DIMENSION: Dimension = {
  id: "dim-wafer",
  from: [0, WAFER_Y, -HALF_WAFER],
  to: [0, WAFER_Y, HALF_WAFER],
  offset: [0.4, 0, 0],
};
/** 레티클 판의 한 변. 판의 오른쪽 모서리를 틀 밖으로 뽑는다. */
const RETICLE_DIMENSION: Dimension = {
  id: "dim-reticle",
  from: [HALF_PLATE, PLATE_Y, -HALF_PLATE],
  to: [HALF_PLATE, PLATE_Y, HALF_PLATE],
  offset: [0.34, 0, 0],
};

/** 라벨이 서는 곳 */
export const MACHINE_ANCHORS: readonly Anchor[] = [
  WAFER_DIMENSION,
  RETICLE_DIMENSION,
].map((d) => ({ id: d.id, position: labelPoint(d) }));

/** 화면에 부품으로 세는 것. 빔 전달관과 받침은 부품이 아니다. */
const partCount = (parts: readonly PartGeometry[]) =>
  parts.filter((p) => Object.hasOwn(PARTS, p.id)).length;

export function MachineLevel({
  colors,
  box,
}: {
  colors: SceneColors;
  /** 장면 상자. 시험용 속성을 적는다. */
  box: RefObject<HTMLDivElement | null>;
}) {
  const scene = useMemo(() => buildParts(), []);
  const all = useMemo(() => [...scene.parts, scene.support], [scene]);
  const material = useMemo(() => materials(colors), [colors]);

  // 명령으로 만든 것은 여기에서 버린다. 메시에는 `dispose={null}`을 준다.
  useEffect(
    () => () => {
      for (const part of all) {
        for (const face of part.faces) face.geometry.dispose();
        part.edges.dispose();
      }
    },
    [all],
  );
  useEffect(
    () => () => {
      for (const m of Object.values(material.face)) m.dispose();
      material.edge.dispose();
      material.floor.dispose();
    },
    [material],
  );

  // 첫 프레임이 그려진 다음에 부품 수를 적는다(시험용).
  const written = useRef(false);
  const pending = useRef(0);
  useFrame(() => {
    if (written.current) return;
    written.current = true;
    pending.current = requestAnimationFrame(() => {
      box.current?.setAttribute("data-parts", String(partCount(scene.parts)));
    });
  });
  useEffect(() => {
    const element = box.current;
    return () => {
      cancelAnimationFrame(pending.current);
      element?.removeAttribute("data-parts");
    };
  }, [box]);

  return (
    <group>
      {/* 윗면이 y = 0이다. */}
      <mesh
        position={[FLOOR_X_M, -FLOOR_SIZE_M[1] / 2, 0]}
        material={material.floor}
        dispose={null}
      >
        <boxGeometry args={FLOOR_SIZE_M} />
      </mesh>
      {all.map((part) => (
        <group key={part.id} name={part.id}>
          {part.faces.map((face) => (
            <mesh
              key={face.geometry.uuid}
              geometry={face.geometry}
              material={material.face[face.role]}
              dispose={null}
            />
          ))}
          <lineSegments
            geometry={part.edges}
            material={material.edge}
            dispose={null}
          />
        </group>
      ))}
      <DimLine
        dimension={WAFER_DIMENSION}
        tick={0.02}
        color={colors["scene-edge"]}
      />
      <DimLine
        dimension={RETICLE_DIMENSION}
        tick={0.02}
        color={colors["scene-edge"]}
      />
      <BeamPath colors={colors} box={box} />
      <Environment colors={colors} />
    </group>
  );
}
