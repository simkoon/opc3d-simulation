// 지연 청크의 입구다. three와 R3F는 이 폴더 안에서만 가져오고, 밖에서는 SceneScreen의 동적 import
// 하나로만 들어온다. 장면은 계산하지 않고 시나리오, 결과, 보기 상태만 읽는다.

import { Canvas, useFrame } from "@react-three/fiber";
import { type RefObject, useEffect, useRef, useState } from "react";
import { formatDim } from "../i18n/format";
import { t } from "../i18n/t";
import { levelOf, type Station } from "../state/viewState";
import { useSimStore } from "../store/simStore";
import { type DimLabel, DimLabels } from "../ui/DimLabels";
import { CameraRig } from "./CameraRig";
import { FOV_DEG, type SceneKey, sceneOf } from "./controls";
import { FIELD_MM, RETICLE_SIDE_MM, WAFER_DIAMETER_MM } from "./dimensions";
import { type Anchor, LabelProjector } from "./LabelProjector";
import { MACHINE_ANCHORS, MachineLevel } from "./levels/MachineLevel";
import { MaskLevel } from "./levels/MaskLevel";
import { PatternLevel } from "./levels/PatternLevel";
import { WAFER_ANCHORS, WaferLevel } from "./levels/WaferLevel";
import { readSceneColors, type SceneColors } from "./tokens";

/** 위치와 near/far는 CameraRig가 정한다. 같은 객체를 넘겨 다시 그릴 때 카메라를 새로 만들지 않는다. */
const CAMERA = { fov: FOV_DEG };

const LEVEL_COMPONENTS: Record<
  SceneKey,
  (props: {
    colors: SceneColors;
    box: RefObject<HTMLDivElement | null>;
  }) => React.ReactNode
> = {
  machine: MachineLevel,
  mask: MaskLevel,
  wafer: WaferLevel,
  pattern: PatternLevel,
};

/** 장면마다 DOM 라벨이 서는 곳 */
const ANCHORS: Partial<Record<SceneKey, readonly Anchor[]>> = {
  machine: MACHINE_ANCHORS,
  wafer: WAFER_ANCHORS,
};
const NO_ANCHORS: readonly Anchor[] = [];

/** 지금 보는 곳의 치수 라벨. 숫자는 dimensions.ts의 것이다. */
function dimLabels(at: Station): DimLabel[] {
  const wafer = {
    id: "dim-wafer",
    text: t("dim.wafer", { d: formatDim(WAFER_DIAMETER_MM) }),
  };
  if (levelOf(at) === "machine") {
    return [
      wafer,
      {
        id: "dim-reticle",
        text: t("dim.reticle", { d: formatDim(RETICLE_SIDE_MM) }),
      },
    ];
  }
  switch (at) {
    case "wafer":
      return [wafer];
    case "field":
      return [
        {
          id: "dim-field",
          text: t("dim.field", {
            w: formatDim(FIELD_MM[0]),
            h: formatDim(FIELD_MM[1]),
          }),
        },
      ];
    default:
      return [];
  }
}

/**
 * 장면 상자에 상태를 적는다. `data-tier`는 첫 프레임 뒤에 한 번, `data-frames`는 프레임을 그릴 때마다
 * 1씩 오른다(시험용. demand 루프가 쉬는지 본다).
 */
function FrameProbe({ box }: { box: RefObject<HTMLDivElement | null> }) {
  const frames = useRef(0);
  const pending = useRef(0);
  useEffect(() => () => cancelAnimationFrame(pending.current), []);
  // useFrame은 그리기 직전이다. 그다음 프레임에 적으면 그림이 올라간 뒤다.
  useFrame(() => {
    frames.current += 1;
    box.current?.setAttribute("data-frames", String(frames.current));
    if (frames.current > 1) return;
    pending.current = requestAnimationFrame(() => {
      box.current?.setAttribute("data-tier", "high");
    });
  });
  return null;
}

export default function SceneCanvas({
  box,
  onArrive,
  onBusy,
  onWheelBlocked,
}: {
  box: RefObject<HTMLDivElement | null>;
  onArrive: (at: Station) => void;
  onBusy: (busy: boolean) => void;
  onWheelBlocked: () => void;
}) {
  // 색은 실행 때 CSS 변수에서 한 번 읽는다.
  const [colors] = useState(() =>
    readSceneColors(getComputedStyle(document.documentElement)),
  );
  // 그려진 축척 단계. 처음에는 지금 값이고 그 뒤에는 CameraRig가 바꾼다. 한 단계만 마운트한다.
  const [drawnLevel, setDrawnLevel] = useState(() =>
    levelOf(useSimStore.getState().view.at),
  );
  const wrapper = useRef<HTMLDivElement>(null);
  const at = useSimStore((s) => s.view.at);
  const Level = LEVEL_COMPONENTS[sceneOf(drawnLevel)];
  return (
    <>
      <div ref={wrapper} data-testid="scene-view" className="h-full w-full">
        <Canvas
          flat
          frameloop="demand"
          dpr={[1, 2]}
          camera={CAMERA}
          onCreated={({ gl }) => {
            // 강제 색 모드에서도 결과의 색은 바뀌지 않는다.
            gl.domElement.style.setProperty("forced-color-adjust", "none");
          }}
        >
          <color attach="background" args={[colors.page]} />
          <Level colors={colors} box={box} />
          <CameraRig
            box={box}
            wrapper={wrapper}
            level={drawnLevel}
            onLevel={setDrawnLevel}
            onArrive={onArrive}
            onBusy={onBusy}
            onWheelBlocked={onWheelBlocked}
          />
          <LabelProjector
            anchors={ANCHORS[sceneOf(drawnLevel)] ?? NO_ANCHORS}
          />
          <FrameProbe box={box} />
        </Canvas>
      </div>
      {/* 캔버스의 형제다. 장면을 바꾸는 opacity 전환과 캔버스의 포인터 처리에 들지 않는다. */}
      <DimLabels labels={dimLabels(at)} />
    </>
  );
}
