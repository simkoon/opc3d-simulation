// 지연 청크의 입구다. three와 R3F는 이 폴더 안에서만 가져오고, 밖에서는 SceneScreen의 동적 import
// 하나로만 들어온다. 장면은 계산하지 않고 시나리오, 결과, 보기 상태만 읽는다.

import { Canvas, useFrame } from "@react-three/fiber";
import { type RefObject, useEffect, useRef, useState } from "react";
import { readSceneColors, type SceneColors } from "./tokens";

/** 기본 시점(02.1-UI-SPEC "Scanner Model"): 정면에서 방위각 -20도, 내려다보는 각 28도 */
const AZIMUTH = (-20 * Math.PI) / 180;
const ELEVATION = (28 * Math.PI) / 180;
/** 바닥 가운데(원점)까지의 거리(m) */
const DISTANCE = 4;
const CAMERA_POSITION: [number, number, number] = [
  DISTANCE * Math.cos(ELEVATION) * Math.sin(AZIMUTH),
  DISTANCE * Math.sin(ELEVATION),
  DISTANCE * Math.cos(ELEVATION) * Math.cos(AZIMUTH),
];

/** 장비 단계의 바닥 평판(m). 윗면이 y = 0이다. */
const FLOOR_SIZE: [number, number, number] = [2.6, 0.04, 1.4];

/** 첫 프레임이 그려진 뒤 장면 상자에 상태를 적는다. */
function FirstFrame({ box }: { box: RefObject<HTMLDivElement | null> }) {
  const drawn = useRef(false);
  const pending = useRef(0);
  useEffect(() => () => cancelAnimationFrame(pending.current), []);
  // useFrame은 그리기 직전이다. 그다음 프레임에 적으면 그림이 올라간 뒤다.
  useFrame(() => {
    if (drawn.current) return;
    drawn.current = true;
    pending.current = requestAnimationFrame(() => {
      box.current?.setAttribute("data-camera", "idle");
      box.current?.setAttribute("data-tier", "high");
    });
  });
  return null;
}

/** 장비 단계의 뿌리. 지금은 바닥뿐이고 스캐너 모형은 여기에 더한다. */
function MachineRoot({ colors }: { colors: SceneColors }) {
  return (
    <group>
      <mesh position={[0, -FLOOR_SIZE[1] / 2, 0]}>
        <boxGeometry args={FLOOR_SIZE} />
        <meshStandardMaterial color={colors["scene-body-dim"]} />
      </mesh>
      {/* 왼쪽 위 앞 */}
      <directionalLight position={[-2, 4, 3]} intensity={2.5} />
    </group>
  );
}

export default function SceneCanvas({
  box,
}: {
  box: RefObject<HTMLDivElement | null>;
}) {
  // 색은 실행 때 CSS 변수에서 한 번 읽는다.
  const [colors] = useState(() =>
    readSceneColors(getComputedStyle(document.documentElement)),
  );
  return (
    <Canvas
      flat
      frameloop="demand"
      dpr={[1, 2]}
      camera={{ position: CAMERA_POSITION, fov: 35, near: 0.1, far: 50 }}
      onCreated={({ gl }) => {
        // 강제 색 모드에서도 결과의 색은 바뀌지 않는다.
        gl.domElement.style.setProperty("forced-color-adjust", "none");
      }}
    >
      <color attach="background" args={[colors.page]} />
      <MachineRoot colors={colors} />
      <FirstFrame box={box} />
    </Canvas>
  );
}
