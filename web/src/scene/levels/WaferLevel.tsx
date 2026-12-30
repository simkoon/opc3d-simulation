// 웨이퍼와 노광 필드 단계(1 = 10 mm). 두 단계는 같은 장면이고 카메라만 다르다(D-31). 노치가 있는 지름
// 300 mm 원판, 원 안에 온전히 드는 노광 필드의 격자(예시 배치), 강조한 가운데 필드, 그 안의 무늬 자리
// 표시, 치수선. 웨이퍼의 +y는 장면의 -z다(coords.ts). 원판은 장비 단계와 같은 어두운 실리콘이고 둘레를
// `scene-edge` 선이 긋는다(D-42 L3).

import { Line } from "@react-three/drei";
import { type ThreeEvent, useThree } from "@react-three/fiber";
import { type RefObject, useEffect, useMemo } from "react";
import { Shape, Vector2 } from "three";
import type { Station } from "../../state/viewState";
import { useSimStore } from "../../store/simStore";
import { LEVEL_VIEW } from "../controls";
import { waferToScene } from "../coords";
import { type Dimension, DimLine, labelPoint, type Point } from "../DimLine";
import {
  FIELD_MM,
  NOTCH_DRAW_MM,
  PATTERN_MARK_MM,
  WAFER_DIAMETER_MM,
} from "../dimensions";
import { RoomReflection } from "../Environment";
import { fieldGrid, waferOutline } from "../fields";
import type { Anchor } from "../LabelProjector";
import type { TierSettings } from "../tier";
import { type SceneColors, WAFER_LOOK } from "../tokens";

/** mm를 장면 단위로 */
const units = (mm: number) => (mm * 1e6) / LEVEL_VIEW.wafer.unitNm;

const RADIUS = units(WAFER_DIAMETER_MM) / 2;
/** 원판의 두께(장면 단위). 그림에만 쓰는 값이다. */
const THICKNESS = 0.2;
/** 원판 면 위에 겹치는 것의 높이(장면 단위). z-fighting을 막고, 위의 것이 아래를 가린다. */
const LIFT = {
  rim: 0.02,
  grid: 0.02,
  center: 0.03,
  mark: 0.04,
  dimension: 0.05,
} as const;
/**
 * 방을 돌리는 각(rad). 이 단계의 카메라(위에서 55~65도)에서 밝은 판 하나가 원판의 왼쪽 위에 비쳐
 * 거울로 읽힌다. 장비 단계의 각으로는 판이 거울 방향에 없어 원판이 고르게 어둡다.
 */
const REFLECTION = { pitch: 0.2, yaw: 1.8 };
/** 둘레의 원호를 나누는 수 */
const RIM_SEGMENTS = 128;
/** 원판의 둘레(장면 단위의 XY). 원판의 모양과 가장자리 선이 같은 점을 쓴다. */
const OUTLINE = waferOutline(RADIUS, units(NOTCH_DRAW_MM), RIM_SEGMENTS);
/** 누른 곳과 뗀 곳이 이보다 멀면 누름이 아니라 끌기다(px). */
const CLICK_SLOP_PX = 6;

const FIELD_W = units(FIELD_MM[0]);
const FIELD_H = units(FIELD_MM[1]);
const MARK = units(PATTERN_MARK_MM);

/** 웨이퍼 (x, y) mm 둘레의 직사각형을 높이 `lift`에 긋는 선분들(점 둘이 하나) */
function rectangle(
  xMm: number,
  yMm: number,
  widthMm: number,
  heightMm: number,
  lift: number,
): Point[] {
  const corners = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([sx, sy]): Point => {
    const [x, , z] = waferToScene(
      (xMm + (sx * widthMm) / 2) * 1e6,
      (yMm + (sy * heightMm) / 2) * 1e6,
      0,
      LEVEL_VIEW.wafer.unitNm,
    );
    return [x, lift, z];
  });
  return corners.flatMap((corner, i) => [corner, corners[(i + 1) % 4]]);
}

const WAFER_DIMENSION: Dimension = {
  id: "dim-wafer",
  from: [-RADIUS, LIFT.dimension, 0],
  to: [RADIUS, LIFT.dimension, 0],
  // 원판의 뒤쪽(화면의 위). 아래에는 다음 축척 버튼이 있다.
  offset: [0, 0, -(RADIUS + 1.5)],
};
/** 필드 치수선 둘은 라벨 하나를 함께 쓴다. 라벨은 가로 선에 선다. */
const FIELD_WIDTH_DIMENSION: Dimension = {
  id: "dim-field",
  from: [-FIELD_W / 2, LIFT.dimension, -FIELD_H / 2],
  to: [FIELD_W / 2, LIFT.dimension, -FIELD_H / 2],
  offset: [0, 0, -0.4],
};
const FIELD_HEIGHT_DIMENSION: Dimension = {
  id: "dim-field-height",
  from: [FIELD_W / 2, LIFT.dimension, -FIELD_H / 2],
  to: [FIELD_W / 2, LIFT.dimension, FIELD_H / 2],
  offset: [0.4, 0, 0],
};

/** 라벨이 서는 곳 */
export const WAFER_ANCHORS: readonly Anchor[] = [
  WAFER_DIMENSION,
  FIELD_WIDTH_DIMENSION,
].map((d) => ({ id: d.id, position: labelPoint(d) }));

/** XY에 그려 x축으로 -90도 돌린다. 마지막 점은 첫 점과 같아 뺀다. */
function waferShape(): Shape {
  return new Shape(OUTLINE.slice(0, -1).map(([x, y]) => new Vector2(x, y)));
}

const EXTRUDE = { depth: THICKNESS, bevelEnabled: false };

export function WaferLevel({
  colors,
  settings,
  box,
}: {
  colors: SceneColors;
  /** 화질 단계의 값. 환경 반사와 웨이퍼의 재질만 정한다. */
  settings: TierSettings;
  /** 장면 상자. 시험용 속성을 적는다. */
  box: RefObject<HTMLDivElement | null>;
}) {
  const at = useSimStore((s) => s.view.at);
  const canvas = useThree((s) => s.gl.domElement);
  const shape = useMemo(waferShape, []);
  const rim = useMemo(
    () => OUTLINE.map(([x, y]): Point => [x, LIFT.rim, -y]),
    [],
  );
  const look = WAFER_LOOK[settings.environment ? "high" : "low"];
  const fields = useMemo(() => fieldGrid(WAFER_DIAMETER_MM, FIELD_MM), []);
  const grid = useMemo(
    () =>
      fields.flatMap((f) =>
        rectangle(f.xMm, f.yMm, FIELD_MM[0], FIELD_MM[1], LIFT.grid),
      ),
    [fields],
  );
  const center = useMemo(
    () => rectangle(0, 0, FIELD_MM[0], FIELD_MM[1], LIFT.center),
    [],
  );
  const mark = useMemo(
    () => rectangle(0, 0, PATTERN_MARK_MM, PATTERN_MARK_MM, LIFT.mark),
    [],
  );

  useEffect(() => {
    const element = box.current;
    element?.setAttribute("data-fields", String(fields.length));
    return () => element?.removeAttribute("data-fields");
  }, [box, fields]);

  // 시험용. 웨이퍼의 모습과, 둘레의 선을 올리는가.
  useEffect(() => {
    const element = box.current;
    element?.setAttribute(
      "data-wafer-look",
      settings.environment ? "mirror" : "flat",
    );
    return () => element?.removeAttribute("data-wafer-look");
  }, [box, settings.environment]);
  useEffect(() => {
    const element = box.current;
    if (rim.length > 0) element?.setAttribute("data-wafer-rim", "1");
    return () => element?.removeAttribute("data-wafer-rim");
  }, [box, rim]);

  // 누르는 면이 사라지면 pointerout이 오지 않는다. 정거장이 바뀌면 포인터 모양을 되돌린다.
  // biome-ignore lint/correctness/useExhaustiveDependencies: at이 바뀔 때마다 되돌린다.
  useEffect(
    () => () => {
      canvas.style.cursor = "";
    },
    [at, canvas],
  );

  /** 누르면 `station`으로 내려가는 보이지 않는 면 */
  const target = (
    station: Station,
    width: number,
    height: number,
    lift: number,
  ) => (
    // biome-ignore lint/a11y/noStaticElementInteractions: DOM이 아니라 three의 물체다. 키보드의 길은 다음 축척 버튼과 사다리다.
    <mesh
      visible={false}
      position={[0, lift, 0]}
      rotation={[-Math.PI / 2, 0, 0]}
      onClick={(event: ThreeEvent<MouseEvent>) => {
        if (event.delta > CLICK_SLOP_PX) return;
        useSimStore.getState().goTo(station);
      }}
      onPointerOver={() => {
        canvas.style.cursor = "pointer";
      }}
      onPointerOut={() => {
        canvas.style.cursor = "";
      }}
    >
      <planeGeometry args={[width, height]} />
    </mesh>
  );

  return (
    <group>
      {/* 윗면이 y = 0이다. 거울 같은 값은 비칠 환경이 있어야 해서, 환경이 없는 낮은 화질은 비금속이다. */}
      <mesh position={[0, -THICKNESS, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <extrudeGeometry args={[shape, EXTRUDE]} />
        <meshStandardMaterial color={colors["scene-wafer"]} {...look} />
      </mesh>
      {/* 가장자리 선. 조명도 환경도 쓰지 않아 두 화질 단계에서 같다. */}
      <Line points={rim} color={colors["scene-edge"]} lineWidth={1.5} />
      <Line points={grid} segments color={colors["scene-edge"]} lineWidth={1} />
      <Line points={center} segments color={colors.ink} lineWidth={1} />

      {/* 누르는 면은 정거장마다 하나다. 다른 단계로 가는 중에는 없다. */}
      {at === "wafer" && target("field", FIELD_W, FIELD_H, LIFT.center)}
      {at === "field" && (
        <>
          <Line points={mark} segments color={colors.ink} lineWidth={1} />
          {target("pattern", MARK, MARK, LIFT.mark)}
          <DimLine
            dimension={FIELD_WIDTH_DIMENSION}
            tick={0.15}
            color={colors["scene-edge"]}
          />
          <DimLine
            dimension={FIELD_HEIGHT_DIMENSION}
            tick={0.15}
            color={colors["scene-edge"]}
          />
        </>
      )}
      {at === "wafer" && (
        <DimLine
          dimension={WAFER_DIMENSION}
          tick={0.6}
          color={colors["scene-edge"]}
        />
      )}

      {/* 왼쪽 위 앞 */}
      <directionalLight position={[-20, 40, 30]} intensity={2.5} />
      {settings.environment && <RoomReflection {...REFLECTION} />}
    </group>
  );
}
