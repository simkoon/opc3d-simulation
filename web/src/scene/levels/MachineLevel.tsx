// 장비 단계(1 = 1 m)의 바탕: 바닥 평판과 방향광. 스캐너 부품은 여기에 더한다.

import { FLOOR_SIZE_M } from "../dimensions";
import type { SceneColors } from "../tokens";

export function MachineLevel({ colors }: { colors: SceneColors }) {
  return (
    <group>
      {/* 윗면이 y = 0이다. */}
      <mesh position={[0, -FLOOR_SIZE_M[1] / 2, 0]}>
        <boxGeometry args={FLOOR_SIZE_M} />
        <meshStandardMaterial color={colors["scene-body-dim"]} />
      </mesh>
      {/* 왼쪽 위 앞 */}
      <directionalLight position={[-2, 4, 3]} intensity={2.5} />
    </group>
  );
}
