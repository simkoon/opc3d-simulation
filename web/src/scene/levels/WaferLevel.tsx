// 웨이퍼와 노광 필드 단계(1 = 10 mm). 두 단계는 같은 장면이고 카메라만 다르다(D-31). 노치가 있는 지름
// 300 mm 원판, 원 안에 온전히 드는 노광 필드의 격자(예시 배치), 강조한 가운데 필드, 그 안의 무늬 자리
// 표시, 치수선. 웨이퍼의 +y는 장면의 -z다(coords.ts).

import { Line } from "@react-three/drei";
import { type ThreeEvent, useThree } from "@react-three/fiber";
import { type RefObject, useEffect, useMemo } from "react";
import { Shape } from "three";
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
import { fieldGrid } from "../fields";
import type { Anchor } from "../LabelProjector";
import type { SceneColors } from "../tokens";

/** mm를 장면 단위로 */
const units = (mm: number) => (mm * 1e6) / LEVEL_VIEW.wafer.unitNm;

const RADIUS = units(WAFER_DIAMETER_MM) / 2;
/** 원판의 두께(장면 단위). 그림에만 쓰는 값이다. */
const THICKNESS = 0.2;
/** 원판 면 위에 겹치는 것의 높이(장면 단위). z-fighting을 막고, 위의 것이 아래를 가린다. */
const LIFT = { grid: 0.02, center: 0.03, mark: 0.04, dimension: 0.05 } as const;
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

/** 아래쪽(-y)에 V 홈이 있는 원. XY에 그려 x축으로 -90도 돌린다. */
function waferShape(): Shape {
  const depth = units(NOTCH_DRAW_MM);
  // 홈의 반폭은 깊이와 같다(직각 홈).
  const half = depth / RADIUS;
  const shape = new Shape();
  shape.absarc(0, 0, RADIUS, -Math.PI / 2 + half, (3 * Math.PI) / 2 - half);
  shape.lineTo(0, -(RADIUS - depth));
  shape.closePath();
  return shape;
}

const EXTRUDE = { depth: THICKNESS, bevelEnabled: false, curveSegments: 128 };

export function WaferLevel({
  colors,
  box,
}: {
  colors: SceneColors;
  /** 장면 상자. 시험용 속성을 적는다. */
  box: RefObject<HTMLDivElement | null>;
}) {
  const at = useSimStore((s) => s.view.at);
  const canvas = useThree((s) => s.gl.domElement);
  const shape = useMemo(waferShape, []);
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
      {/* 윗면이 y = 0이다. 거울 같은 값(metalness 0.9, roughness 0.15)은 비칠 환경이 있어야 한다. 방향광
          하나로는 원판이 검게 죽어, 환경을 굽기 전까지 낮춘 값을 쓴다(02.1-UI-SPEC "재질과 조명"). */}
      <mesh position={[0, -THICKNESS, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <extrudeGeometry args={[shape, EXTRUDE]} />
        <meshStandardMaterial
          color={colors["scene-wafer"]}
          metalness={0.35}
          roughness={0.35}
        />
      </mesh>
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
    </group>
  );
}
