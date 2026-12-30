// 장비 단계의 빛: 코드로 만든 방을 한 번 구운 환경 반사, 방향광 하나, 바닥의 접촉 그림자(D-30,
// 02.1-UI-SPEC "재질과 조명"). 내려받는 파일이 없다. 환경은 배경으로 그리지 않는다. 장비 단계에서만
// 마운트한다.

import { ContactShadows } from "@react-three/drei";
import { useThree } from "@react-three/fiber";
import { memo, useEffect } from "react";
import { PMREMGenerator } from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { FLOOR_SIZE_M, FLOOR_X_M } from "./dimensions";
import type { SceneColors } from "./tokens";

/** 하이라이트가 흰색으로 날아가지 않는 세기 */
const ENVIRONMENT_INTENSITY = 0.75;
/**
 * 굽는 큐브맵 한 면의 크기(px)와 첫 흐림. 소프트웨어 GL에서는 셰이더를 컴파일하는 시간이 길어 흐림
 * 셰이더를 쓰지 않는다. 거친 면의 흐린 반사는 PMREM의 mip이 만든다.
 */
const ENVIRONMENT_SIZE = 128;
const ENVIRONMENT_BLUR = 0;
/** 방을 돌려 밝은 창이 웨이퍼의 거울 방향에 오게 한다(y축, rad). */
const ENVIRONMENT_YAW = 0.6;
/**
 * 접촉 그림자의 크기. drei `ContactShadows`는 이 배열이 새것이면 렌더 타깃과 형상을 다시 만들고 옛것을
 * 버리지 않는다.
 */
const SHADOW_SCALE: [number, number] = [FLOOR_SIZE_M[0], FLOOR_SIZE_M[2]];

/**
 * `memo`: 결과가 바뀌어 장비 단계가 다시 그려져도 여기는 다시 렌더하지 않는다. `ContactShadows`는
 * 렌더할 때마다 그림자를 다시 굽는다.
 */
export const Environment = memo(function Environment({
  colors,
}: {
  colors: SceneColors;
}) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const invalidate = useThree((s) => s.invalidate);

  useEffect(() => {
    const generator = new PMREMGenerator(gl);
    const room = new RoomEnvironment();
    const target = generator.fromScene(room, ENVIRONMENT_BLUR, 0.1, 100, {
      size: ENVIRONMENT_SIZE,
    });
    scene.environment = target.texture;
    scene.environmentIntensity = ENVIRONMENT_INTENSITY;
    scene.environmentRotation.set(0, ENVIRONMENT_YAW, 0);
    room.dispose();
    generator.dispose();
    invalidate();
    return () => {
      scene.environment = null;
      scene.environmentIntensity = 1;
      scene.environmentRotation.set(0, 0, 0);
      target.dispose();
    };
  }, [gl, scene, invalidate]);

  return (
    <>
      {/* 왼쪽 위 앞 */}
      <directionalLight position={[-2, 4, 3]} intensity={1.6} />
      {/* 장비는 움직이지 않으므로 한 번만 굽는다. 바닥 윗면 바로 위다. */}
      <ContactShadows
        frames={1}
        position={[FLOOR_X_M, 0.001, 0]}
        scale={SHADOW_SCALE}
        far={1.8}
        blur={2.2}
        opacity={0.85}
        resolution={512}
        color={colors.page}
      />
    </>
  );
});
