// 장비 단계(1 = 1 m): 컷어웨이 스캐너의 개념 모델(SCN-01, D-28, D-30). 형상은 parts.ts의 것이고 여기는
// 재질을 입히고 모서리선, 사라지는 바닥과 격자, 치수선을 더한다. 재질은 역할마다 하나를 나눠 쓴다.
//
// 레티클 위의 마스크 무늬와 웨이퍼 위의 결과 무늬는 실제보다 크게 그린다. 돋보기 창이나 떠 있는 삽화를
// 만들지 않는다(D-31).
//
// 부품 여섯은 누를 수 있다(D-28). 라벨 버튼과 같은 선택이고, 6px 넘게 끈 것은 회전이다. 호버와 선택은
// 모서리선만 바꾼다.

import { Line } from "@react-three/drei";
import { type ThreeEvent, useFrame, useThree } from "@react-three/fiber";
import { type RefObject, useEffect, useMemo, useRef, useState } from "react";
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  LineBasicMaterial,
  type Material,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
} from "three";
import {
  CLICK_SLOP_PX,
  onFocusPart,
  onHoverPart,
  PART_IDS,
  type PartId,
  partOfStation,
  selectPart,
  setHoverPart,
} from "../../state/parts";
import type { Show } from "../../state/viewState";
import { useSimStore } from "../../store/simStore";
import { goToPart } from "../../ui/choosePart";
import { BeamPath } from "../BeamPath";
import { fitRect } from "../coords";
import { type Dimension, DimLine, labelPoint } from "../DimLine";
import {
  FLOOR_GRID_M,
  FLOOR_RADIUS_M,
  PARTS,
  RETICLE_SIDE_MM,
  WAFER_DIAMETER_MM,
} from "../dimensions";
import { Environment } from "../Environment";
import { floorDisc, floorGrid } from "../floor";
import type { Anchor } from "../LabelProjector";
import {
  buildParts,
  type FaceRole,
  labelAnchors,
  type PartGeometry,
  type PatternRect,
  reticlePatternRect,
  waferPatternRect,
} from "../parts";
import { patternSize } from "../pattern";
import type { ResultState } from "../resultState";
import { LightMap } from "../results/LightMap";
import { MaskMap } from "../results/MaskMap";
import { Orders } from "../results/Orders";
import { ResistPlan } from "../results/ResistPlan";
import { ResultFrame } from "../results/ResultFrame";
import { SourceDisc } from "../results/SourceDisc";
import { ARC_STEP_DEG } from "../source";
import type { TierSettings } from "../tier";
import {
  GLASS_OPACITY,
  type SceneColors,
  WAFER_LOOK,
  WATER_OPACITY,
} from "../tokens";
import type { SceneResult } from "../useResult";

/** 면이 모서리선 뒤로 조금 물러난다. 겹치는 선이 깜빡이지 않는다. */
const BEHIND_LINES = {
  polygonOffset: true,
  polygonOffsetFactor: 1,
  polygonOffsetUnits: 1,
} as const;

function materials(colors: SceneColors, reflective: boolean) {
  const solid = (color: string, metalness: number, roughness: number) =>
    new MeshStandardMaterial({
      color,
      // 환경 반사가 없으면 금속은 검게 가라앉는다. 비금속으로 두어 반구광을 다 받는다.
      metalness: reflective ? metalness : 0,
      roughness: reflective ? roughness : Math.max(roughness, 0.5),
      ...BEHIND_LINES,
    });
  const clear = { transparent: true, depthWrite: false } as const;
  const face: Record<FaceRole, Material> = {
    body: solid(colors["scene-body"], 0.6, 0.45),
    "body-dim": solid(colors["scene-body-dim"], 0.6, 0.55),
    // 잘린 면은 시선과 빛의 방향이 바뀌어도 한 가지 평면 색이어야 "잘라서 안을 본다"로 읽힌다.
    cut: new MeshBasicMaterial({
      color: colors["scene-cut"],
      toneMapped: false,
      ...BEHIND_LINES,
    }),
    base: solid(colors["scene-base"], 0.3, 0.7),
    glass: new MeshPhysicalMaterial({
      color: colors["scene-glass"],
      metalness: 0,
      roughness: 0.05,
      // 유리는 환경 반사로 읽힌다. 굴절(transmission)은 그리지 않는다.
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
    // 웨이퍼 단계와 같은 값(D-42 L3)
    wafer: new MeshStandardMaterial({
      color: colors["scene-wafer"],
      ...WAFER_LOOK[reflective ? "high" : "low"],
      ...BEHIND_LINES,
    }),
  };
  const edge = new LineBasicMaterial({
    color: colors["scene-edge"],
    toneMapped: false,
  });
  // 가리키거나 포커스가 온 부품
  const edgeInk = new LineBasicMaterial({
    color: colors.ink,
    toneMapped: false,
  });
  return { face, edge, edgeInk };
}

/** 격자 선에 섞는 모서리선 색의 비. 장비의 선보다 조용해야 한다. */
const GRID_MIX = 0.12;

/** `from`을 계수마다 바탕색으로 흐린 꼭짓점 색 */
function faded(from: Color, page: Color, fade: Float32Array): BufferAttribute {
  const color = new Color();
  const values = new Float32Array(fade.length * 3);
  fade.forEach((t, i) => {
    color
      .copy(from)
      .lerp(page, t)
      .toArray(values, i * 3);
  });
  return new BufferAttribute(values, 3);
}

/**
 * 바닥 원판과 1 m 격자(D-42 L4). 조명 없는 꼭짓점 색이라 가장자리가 바탕색과 같고, 모서리가 보이지 않는다.
 * 프레임마다 하는 일이 없다.
 */
function createFloor(colors: SceneColors, segments: number) {
  const base = new Color(colors["scene-base"]);
  const page = new Color(colors.page);
  const mesh = floorDisc(FLOOR_RADIUS_M, segments);
  const disc = new BufferGeometry()
    .setAttribute("position", new BufferAttribute(mesh.positions, 3))
    .setAttribute("color", faded(base, page, mesh.fade));
  disc.setIndex(mesh.indices);
  const lines = floorGrid(FLOOR_RADIUS_M, FLOOR_GRID_M);
  const line = base.clone().lerp(new Color(colors["scene-edge"]), GRID_MIX);
  const grid = new BufferGeometry()
    .setAttribute("position", new BufferAttribute(lines.positions, 3))
    .setAttribute("color", faded(line, page, lines.fade));
  const flat = { vertexColors: true, toneMapped: false } as const;
  // 원판은 격자와 겹쳐 깜빡이지 않게 조금 물러난다.
  const surface = new MeshBasicMaterial({ ...flat, ...BEHIND_LINES });
  const stroke = new LineBasicMaterial(flat);
  return {
    disc,
    grid,
    surface,
    stroke,
    dispose() {
      for (const resource of [disc, grid, surface, stroke]) resource.dispose();
    },
  };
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

/** 부품 라벨이 점에서 떨어지는 쪽과 거리(px). 치수 라벨 둘의 높이를 비켜 선다. */
const CALLOUTS: Record<PartId, NonNullable<Anchor["callout"]>> = {
  laser: { side: "left", dx: 40, dy: 0 },
  illuminator: { side: "right", dx: 40, dy: 0 },
  reticle: { side: "right", dx: 56, dy: 16 },
  lens: { side: "right", dx: 72, dy: 0 },
  hood: { side: "right", dx: 72, dy: -40 },
  stage: { side: "right", dx: 56, dy: 16 },
};

/** 라벨이 서는 곳. 치수 라벨이 먼저 서고 부품 라벨이 비킨다. */
export const MACHINE_ANCHORS: readonly Anchor[] = [
  ...[WAFER_DIMENSION, RETICLE_DIMENSION].map((d) => ({
    id: d.id,
    position: labelPoint(d),
  })),
  ...PART_IDS.map((id) => ({
    id: `part-${id}`,
    position: labelAnchors[id],
    callout: CALLOUTS[id],
  })),
];

/** 모서리선은 누르는 대상이 아니다. 선의 잡는 폭이 1 m라 빈 곳을 눌러도 잡힌다. */
const noRaycast = () => null;

/** 선택된 부품의 2px 모서리선 */
function SelectedEdges({ part, color }: { part: PartGeometry; color: string }) {
  const points = useMemo(() => {
    const position = part.edges.getAttribute("position");
    return Array.from(
      { length: position.count },
      (_, i): [number, number, number] => [
        position.getX(i),
        position.getY(i),
        position.getZ(i),
      ],
    );
  }, [part]);
  return (
    <Line
      points={points}
      segments
      color={color}
      lineWidth={2}
      toneMapped={false}
      raycast={noRaycast}
    />
  );
}

/** 호버는 마우스처럼 떠 있을 수 있는 포인터에만 있다. */
const HOVER_QUERY = "(hover: hover) and (pointer: fine)";

/** 부품의 누르기와 가리키기. 앞의 부품 하나만 받는다. */
function usePartPointer() {
  const canvas = useThree((s) => s.gl.domElement);
  const current = useRef<PartId | null>(null);
  const leave = useRef(() => {
    current.current = null;
    canvas.style.cursor = "";
    setHoverPart(null);
  });
  // 장면이 바뀌면 벗어난 알림이 오지 않는다.
  useEffect(() => {
    const out = leave.current;
    return () => {
      if (current.current) out();
    };
  }, []);
  return (id: PartId) => ({
    onClick: (event: ThreeEvent<MouseEvent>) => {
      event.stopPropagation();
      if (event.delta > CLICK_SLOP_PX) return;
      goToPart(id);
      selectPart(id);
    },
    onPointerOver: (event: ThreeEvent<PointerEvent>) => {
      event.stopPropagation();
      if (!window.matchMedia(HOVER_QUERY).matches) return;
      current.current = id;
      canvas.style.cursor = "pointer";
      setHoverPart(id);
    },
    onPointerOut: () => {
      if (current.current === id) leave.current();
    },
  });
}

/** 가리키는 부품과 라벨의 포커스가 있는 부품 */
function usePointedParts(): ReadonlySet<PartId | null> {
  const invalidate = useThree((s) => s.invalidate);
  const [hovered, setHovered] = useState<PartId | null>(null);
  const [focused, setFocused] = useState<PartId | null>(null);
  useEffect(() => onHoverPart(setHovered), []);
  useEffect(() => onFocusPart(setFocused), []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: 모서리선이 바뀌면 한 번 그린다.
  useEffect(() => invalidate(), [hovered, focused, invalidate]);
  return new Set([hovered, focused]);
}

/** 화면에 부품으로 세는 것. 빔 전달관과 받침은 부품이 아니다. */
const partCount = (parts: readonly PartGeometry[]) =>
  parts.filter((p) => Object.hasOwn(PARTS, p.id)).length;

/** 광원 원판과 회절 차수. 결과의 값이고, 배율의 NA 최댓값만 코어의 컨트롤에서 온다. */
function Light({
  result: { meta, pupil },
  colors,
  dimmed,
  arcStepDeg,
}: {
  result: SceneResult;
  colors: SceneColors;
  dimmed: boolean;
  arcStepDeg: number;
}) {
  const naMax = useSimStore(
    (s) =>
      s.opticsInfo?.shapes
        .find((shape) => shape.id === meta.optics.shape)
        ?.controls.find((c) => c.field === "na")?.max,
  );
  if (!pupil || naMax === undefined) return null;
  return (
    <>
      <SourceDisc pupil={pupil} colors={colors} dimmed={dimmed} />
      <Orders
        pupil={pupil}
        naMax={naMax}
        colors={colors}
        dimmed={dimmed}
        arcStepDeg={arcStepDeg}
      />
    </>
  );
}

/** 무늬 단위로 그린 것을 장비의 무늬 자리(판, 원판) 위에 맞춰 놓는다. */
function OnRect({
  rect: { center, side },
  result,
  children,
}: {
  rect: PatternRect;
  result: SceneResult;
  children: React.ReactNode;
}) {
  const size = patternSize(result.meta);
  return (
    <group position={center} scale={fitRect(size, size, side).scale}>
      {children}
    </group>
  );
}

/** 결과에 묶인 것: 광원과 차수, 두 무늬와 그 둘레의 테두리 */
function Results({
  result,
  colors,
  show,
  dimmed,
  stale,
  arcStepDeg,
}: {
  result: SceneResult;
  colors: SceneColors;
  show: Show;
  dimmed: boolean;
  stale: boolean;
  arcStepDeg: number;
}) {
  const side = patternSize(result.meta);
  // 계산되지 않음에서는 컨투어가 없다(2D와 같다). 웨이퍼가 비지 않게 흐린 빛의 지도를 둔다.
  const light = show === "light" || (dimmed && !result.resist);
  return (
    <>
      <Light
        result={result}
        colors={colors}
        dimmed={dimmed}
        arcStepDeg={arcStepDeg}
      />
      <OnRect rect={reticlePatternRect} result={result}>
        <MaskMap result={result} colors={colors} dimmed={dimmed} />
        <ResultFrame side={side} shown={stale} colors={colors} />
      </OnRect>
      <OnRect rect={waferPatternRect} result={result}>
        {light ? (
          <LightMap result={result} colors={colors} hairline dimmed={dimmed} />
        ) : (
          <ResistPlan result={result} colors={colors} dimmed={dimmed} />
        )}
        <ResultFrame side={side} shown={stale} colors={colors} />
      </OnRect>
    </>
  );
}

export function MachineLevel({
  colors,
  box,
  result,
  state,
  settings,
}: {
  colors: SceneColors;
  /** 화질 단계의 값. 형상의 분할 수, 유리와 물의 면, 환경, 접촉 그림자만 정한다. */
  settings: TierSettings;
  /** 장면 상자. 시험용 속성을 적는다. */
  box: RefObject<HTMLDivElement | null>;
  /** 첫 결과 전에는 null이고 무늬 자리에 아무것도 없다. */
  result: SceneResult | null;
  state: ResultState;
}) {
  const show = useSimStore((s) => s.view.show);
  const selected = useSimStore((s) => partOfStation(s.view.at));
  const pointed = usePointedParts();
  const pointer = usePartPointer();
  const scene = useMemo(
    () => buildParts(settings.cylinderSegments),
    [settings.cylinderSegments],
  );
  const all = useMemo(() => [...scene.parts, scene.support], [scene]);
  const material = useMemo(
    () => materials(colors, settings.environment),
    [colors, settings.environment],
  );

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
      material.edgeInk.dispose();
    },
    [material],
  );
  const floor = useMemo(
    () => createFloor(colors, settings.cylinderSegments),
    [colors, settings.cylinderSegments],
  );
  useEffect(() => () => floor.dispose(), [floor]);

  // 시험용. 웨이퍼의 모습과, 어두운 웨이퍼의 둘레를 긋는 `stage`의 모서리선을 올리는가.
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
    const rim = scene.parts.find((p) => p.id === "stage")?.edges;
    if (rim && rim.getAttribute("position").count > 0) {
      element?.setAttribute("data-wafer-rim", "1");
    }
    return () => element?.removeAttribute("data-wafer-rim");
  }, [box, scene]);

  // 첫 프레임이 그려진 다음에 부품 수를 적는다(시험용).
  const written = useRef(false);
  const pending = useRef(0);
  useFrame(() => {
    if (written.current) return;
    written.current = true;
    pending.current = requestAnimationFrame(() => {
      box.current?.setAttribute("data-parts", String(partCount(scene.parts)));
      box.current?.setAttribute("data-floor-grid", String(FLOOR_GRID_M));
    });
  });
  useEffect(() => {
    const element = box.current;
    return () => {
      cancelAnimationFrame(pending.current);
      element?.removeAttribute("data-parts");
      element?.removeAttribute("data-floor-grid");
    };
  }, [box]);

  return (
    <group>
      <mesh
        name="floor"
        geometry={floor.disc}
        material={floor.surface}
        raycast={noRaycast}
        dispose={null}
      />
      <lineSegments
        geometry={floor.grid}
        material={floor.stroke}
        raycast={noRaycast}
        dispose={null}
      />
      {all.map((part) => {
        // 빔 전달관과 받침은 부품이 아니다.
        const id = PART_IDS.find((p) => p === part.id);
        return (
          <group key={part.id} name={part.id} {...(id && pointer(id))}>
            {part.faces.map((face) => (
              <mesh
                key={face.geometry.uuid}
                geometry={face.geometry}
                material={material.face[face.role]}
                // 낮은 화질의 유리와 물은 모서리선만 그린다. 감춘 면도 누를 수는 있다.
                visible={
                  settings.glassFaces ||
                  (face.role !== "glass" && face.role !== "water")
                }
                dispose={null}
              />
            ))}
            <lineSegments
              geometry={part.edges}
              material={
                id && pointed.has(id) ? material.edgeInk : material.edge
              }
              raycast={noRaycast}
              dispose={null}
            />
            {id && id === selected && (
              <SelectedEdges part={part} color={colors.ink} />
            )}
          </group>
        );
      })}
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
      {result && (
        <Results
          result={result}
          colors={colors}
          show={show}
          dimmed={state === "not-computed"}
          stale={state === "preview" || state === "computing"}
          // 낮은 화질은 원통처럼 호의 분할도 절반이다.
          arcStepDeg={(ARC_STEP_DEG * 64) / settings.cylinderSegments}
        />
      )}
      <Environment
        colors={colors}
        environment={settings.environment}
        contactShadows={settings.contactShadows}
      />
    </group>
  );
}
