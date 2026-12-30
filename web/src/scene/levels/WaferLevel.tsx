// 웨이퍼와 노광 필드 단계(1 = 10 mm)의 바탕: 지름 300 mm 원판과 방향광. 두 단계는 같은 장면이고
// 카메라만 다르다.

import { LEVEL_VIEW } from "../controls";
import { WAFER_DIAMETER_MM } from "../dimensions";
import type { SceneColors } from "../tokens";

/** 장면 단위의 반지름 */
const RADIUS = (WAFER_DIAMETER_MM * 1e6) / LEVEL_VIEW.wafer.unitNm / 2;
/** 원판의 두께(장면 단위). 그림에만 쓰는 값이다. */
const THICKNESS = 0.2;

export function WaferLevel({ colors }: { colors: SceneColors }) {
  return (
    <group>
      {/* 윗면이 y = 0이다. 거울 같은 값(metalness 0.9, roughness 0.15)은 비칠 환경이 있어야 한다. 방향광
          하나로는 원판이 검게 죽어, 환경을 굽기 전까지 낮춘 값을 쓴다(02.1-UI-SPEC "재질과 조명"). */}
      <mesh position={[0, -THICKNESS / 2, 0]}>
        <cylinderGeometry args={[RADIUS, RADIUS, THICKNESS, 128]} />
        <meshStandardMaterial
          color={colors["scene-wafer"]}
          metalness={0.35}
          roughness={0.35}
        />
      </mesh>
      {/* 왼쪽 위 앞 */}
      <directionalLight position={[-20, 40, 30]} intensity={2.5} />
    </group>
  );
}
