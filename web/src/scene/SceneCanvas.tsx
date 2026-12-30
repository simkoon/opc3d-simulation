// 지연 청크의 입구다. three와 R3F는 이 폴더 안에서만 가져오고, 밖에서는 SceneScreen의 동적 import
// 하나로만 들어온다. 장면은 계산하지 않고 시나리오, 결과, 보기 상태만 읽는다.

import { Canvas, useFrame, useThree } from "@react-three/fiber";
import {
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { WebGLRenderer } from "three";
import { formatDim } from "../i18n/format";
import { t } from "../i18n/t";
import { computeView, ROI_MIN_HALF_WIDTH_NM } from "../render/view";
import { partOfStation } from "../state/parts";
import { levelOf, type Station } from "../state/viewState";
import { takeRendererName } from "../state/webgl";
import { useSimStore } from "../store/simStore";
import { type DimLabel, DimLabels } from "../ui/DimLabels";
import { useMedia } from "../ui/useMedia";
import { CameraRig } from "./CameraRig";
import { FOV_DEG, type SceneKey, sceneOf } from "./controls";
import { UNIT_NM } from "./coords";
import { FIELD_MM, RETICLE_SIDE_MM, WAFER_DIAMETER_MM } from "./dimensions";
import { type Anchor, LabelProjector } from "./LabelProjector";
import { MACHINE_ANCHORS, MachineLevel } from "./levels/MachineLevel";
import { MaskLevel } from "./levels/MaskLevel";
import { floorBar, PatternLevel } from "./levels/PatternLevel";
import { WAFER_ANCHORS, WaferLevel } from "./levels/WaferLevel";
import { orderMarks, selectOrders } from "./orders";
import { type ResultState, resultState, showsLightMap } from "./resultState";
import { thicknessBar } from "./results/Resist";
import { useSectionCut } from "./results/Section";
import { keepsSolid } from "./steady";
import { MASK_EDGE } from "./textures";
import {
  decideTier,
  initialTier,
  maxDpr,
  type Tier,
  type TierSettings,
  tierSettings,
} from "./tier";
import { readSceneColors, type SceneColors } from "./tokens";
import { type SceneResult, useSceneResult } from "./useResult";

/** 위치와 near/far는 CameraRig가 정한다. 같은 객체를 넘겨 다시 그릴 때 카메라를 새로 만들지 않는다. */
const CAMERA = { fov: FOV_DEG };

const LEVEL_COMPONENTS: Record<
  SceneKey,
  (props: {
    colors: SceneColors;
    box: RefObject<HTMLDivElement | null>;
    result: SceneResult | null;
    state: ResultState;
    onSection: (intervals: number | null) => void;
    settings: TierSettings;
  }) => React.ReactNode
> = {
  machine: MachineLevel,
  mask: MaskLevel,
  wafer: WaferLevel,
  pattern: PatternLevel,
};

/** 장면마다 DOM 라벨이 서는 곳. nm 단계의 자리는 결과의 창에서 온다(`useAnchors`). */
const ANCHORS: Partial<Record<SceneKey, readonly Anchor[]>> = {
  machine: MACHINE_ANCHORS,
  wafer: WAFER_ANCHORS,
};
const NO_ANCHORS: readonly Anchor[] = [];

/**
 * 그려진 장면의 라벨 자리. 같은 창에서는 같은 목록이다. 창과 컷라인은 그려 둔 결과의 것이다. `solid`는 두께 라벨의 자리만 정한다. 바닥 치수선은
 * 입체가 없어도(전면에서 없어짐) 잘린 면 밑에 있다.
 */
function useAnchors(
  scene: SceneKey,
  result: SceneResult | null,
  solid: boolean,
  state: ResultState,
): readonly Anchor[] {
  const meta = result?.meta ?? null;
  const hasResist = !!result?.resist;
  const show = useSimStore((s) => s.view.show);
  const cut = useSectionCut(result);
  // 단면은 인쇄 패턴 단계에서 빛의 지도가 아닐 때만 있다(`PatternLevel`과 같은 값).
  const section =
    scene === "pattern" && !showsLightMap(show, state, hasResist) ? cut : null;
  return useMemo(() => {
    if (scene === "pattern" || scene === "mask") {
      if (!meta) return NO_ANCHORS;
      // 단면에서는 바닥 치수선도 잘린 면으로 간다.
      const floor = floorBar(`dim-${scene}-bar`, meta, section).anchor;
      // 입체가 없으면 두께의 자리도 없고, 자리가 없는 라벨은 숨는다.
      return solid ? [floor, thicknessBar(meta, cut).anchor] : [floor];
    }
    return ANCHORS[scene] ?? NO_ANCHORS;
  }, [scene, meta, solid, section, cut]);
}

/** 지금 보는 곳의 치수 라벨(장비와 웨이퍼). 숫자는 dimensions.ts의 것이다. nm 단계의 것은 DimLabels가 짓는다. */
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

/** 화질과 그에 딸린 것을 적는 속성 */
const PROBE_ATTRIBUTES = [
  "data-frames",
  "data-tier",
  "data-environment",
  "data-contact-shadow",
];

/**
 * 장면 상자에 상태를 적는다. `data-frames`는 프레임을 그릴 때마다 1씩 오른다(demand 루프가 쉬는지 본다).
 * 화질 단계와, 지금 장면에 환경 맵과 접촉 그림자가 있는가는 그린 프레임의 뒤에 적는다. 모두 시험용이고
 * `data-tier`는 주석 한 줄의 근거이기도 하다.
 */
function FrameProbe({
  box,
  tier,
}: {
  box: RefObject<HTMLDivElement | null>;
  tier: Tier;
}) {
  const invalidate = useThree((s) => s.invalidate);
  const frames = useRef(0);
  const pending = useRef(0);
  const current = useRef(tier);
  current.current = tier;
  // 단계가 바뀌면 적을 프레임이 하나는 있어야 한다.
  // biome-ignore lint/correctness/useExhaustiveDependencies: 단계가 바뀔 때마다 그린다.
  useEffect(() => invalidate(), [tier, invalidate]);
  useEffect(() => {
    const element = box.current;
    return () => {
      cancelAnimationFrame(pending.current);
      pending.current = 0;
      for (const name of PROBE_ATTRIBUTES) element?.removeAttribute(name);
    };
  }, [box]);
  // useFrame은 그리기 직전이다. 그다음 프레임에 적으면 그림이 올라간 뒤다.
  useFrame(({ scene }) => {
    frames.current += 1;
    box.current?.setAttribute("data-frames", String(frames.current));
    if (pending.current) return;
    pending.current = requestAnimationFrame(() => {
      pending.current = 0;
      const element = box.current;
      if (!element) return;
      element.setAttribute("data-tier", current.current);
      element.setAttribute("data-environment", scene.environment ? "1" : "0");
      element.setAttribute(
        "data-contact-shadow",
        scene.getObjectByName("contact-shadow") ? "1" : "0",
      );
    });
  });
  return null;
}

/** context를 잃은 뒤 브라우저가 돌려주기를 기다리는 시간(ms). 그 뒤에는 다시 그리기를 사람에게 맡긴다. */
export const CONTEXT_RESTORE_WAIT_MS = 3000;

/**
 * WebGL context의 손실과 복구. three가 `webglcontextlost`의 기본 동작을 막고 복구 뒤에 GL 상태를 다시
 * 만든다. 구운 것(환경 맵, 접촉 그림자)과 텍스처는 `onRestored`가 장면을 다시 마운트해 올린다.
 */
function ContextGuard({
  onRestored,
  onLost,
}: {
  onRestored: () => void;
  /** 기다려도 돌아오지 않았다. */
  onLost: () => void;
}) {
  const canvas = useThree((s) => s.gl.domElement);
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    let timer = 0;
    const lost = () => {
      clearTimeout(timer);
      timer = window.setTimeout(onLost, CONTEXT_RESTORE_WAIT_MS);
    };
    const restored = () => {
      clearTimeout(timer);
      onRestored();
      invalidate();
    };
    canvas.addEventListener("webglcontextlost", lost);
    canvas.addEventListener("webglcontextrestored", restored);
    return () => {
      clearTimeout(timer);
      canvas.removeEventListener("webglcontextlost", lost);
      canvas.removeEventListener("webglcontextrestored", restored);
    };
  }, [canvas, invalidate, onLost, onRestored]);
  return null;
}

/**
 * 이 페이지의 화질. 소프트웨어 렌더러면 처음부터 `low`다(D-41). 한 번 낮춘 뒤에는 2D에 다녀오거나 다시
 * 그려도 올리지 않는다.
 */
let pageTier: Tier | null = null;
function currentTier(): Tier {
  if (pageTier === null) pageTier = initialTier(takeRendererName());
  return pageTier;
}

/** 장면에 그린 결과의 요약. 시험용 속성이 된다. */
interface Drawn {
  version: number;
  contourLines: number;
  /** 그린 타깃 윤곽의 수. 타깃을 그리지 않는 장면에서는 null */
  targetLines: number | null;
  resistPolygons: number;
  /** 그린 레지스트 입체의 높이(장면 단위)와 구멍의 수. 입체를 그리지 않으면 null */
  resistHeight: number | null;
  resistHoles: number | null;
  /** 그린 단면의 레지스트 구간 수. 단면을 그리지 않으면 null */
  sectionIntervals: number | null;
  /** 컨투어를 읽은 창(nm) `왼쪽,오른쪽,아래,위`. 컨투어가 없으면 null */
  window: string | null;
  /** 그린 회절 차수, 광원 조각의 수와 스펙트럼을 그렸는가(1). 퓨필 데이터가 없으면 null */
  orders: number | null;
  sourceArcs: number | null;
  spectrum: number | null;
  /** 스펙트럼 밑에 어두운 바탕을 깔았는가(1). 차수를 그리면 null */
  spectrumBacking: number | null;
  /** 퓨필 면에 광원의 윤곽을 그린 차수와 기호를 남긴 차수의 수. 이어진 스펙트럼이면 0 */
  orderImages: number | null;
  orderDots: number | null;
  /** 윤곽을 그렸으면 그 모양인 광원의 호의 수 */
  orderArcs: number | null;
  /** 마스크를 크롬과 석영으로 가르는 투과율. 마스크를 그리지 않는 장면에서는 null */
  maskEdge: number | null;
}

/** 그린 프레임의 상태와 결과. 결과를 그리지 않는 단계에서는 `result`가 null이다. */
interface Frame {
  state: ResultState;
  result: Drawn | null;
}

/** 그린 결과를 장면 상자에 적는 속성 */
const DRAWN_ATTRIBUTES = [
  "data-result-state",
  "data-result-version",
  "data-contour-lines",
  "data-target-lines",
  "data-resist-polygons",
  "data-resist-height",
  "data-resist-holes",
  "data-section-intervals",
  "data-resist-window",
  "data-orders",
  "data-source-arcs",
  "data-spectrum",
  "data-spectrum-backing",
  "data-order-images",
  "data-order-dots",
  "data-order-arcs",
  "data-mask-edge",
  "data-gl-textures",
  "data-gl-geometries",
  "data-gl-programs",
  "data-gl-program-serial",
] as const;

/** GPU에 올라가 있는 것의 수(`gl.info`). 시험용이다. */
interface GpuCounts {
  textures: number;
  geometries: number;
  programs: number;
  /** 지금 있는 셰이더 프로그램의 가장 큰 번호. 버리고 다시 컴파일하면 수가 같아도 오른다. */
  programSerial: number;
}

const gpuCounts = ({ memory, programs }: WebGLRenderer["info"]): GpuCounts => ({
  textures: memory.textures,
  geometries: memory.geometries,
  programs: programs?.length ?? 0,
  programSerial: Math.max(0, ...(programs ?? []).map((p) => p.id)),
});

function writeDrawn(
  element: HTMLElement,
  frame: Frame | null,
  counts: GpuCounts | null,
): void {
  const drawn = frame?.result;
  const values = frame && [
    frame.state,
    ...(drawn
      ? [
          drawn.version,
          drawn.contourLines,
          drawn.targetLines,
          drawn.resistPolygons,
          drawn.resistHeight,
          drawn.resistHoles,
          drawn.sectionIntervals,
          drawn.window,
          drawn.orders,
          drawn.sourceArcs,
          drawn.spectrum,
          drawn.spectrumBacking,
          drawn.orderImages,
          drawn.orderDots,
          drawn.orderArcs,
          drawn.maskEdge,
          counts?.textures,
          counts?.geometries,
          counts?.programs,
          counts?.programSerial,
        ]
      : []),
  ];
  for (const [i, name] of DRAWN_ATTRIBUTES.entries()) {
    const value = values?.[i];
    if (value === null || value === undefined) element.removeAttribute(name);
    else element.setAttribute(name, String(value));
  }
}

/**
 * 결과를 그린 프레임의 **뒤에** 장면 상자에 적는다. 스토어의 번호가 아니라 그린 번호다
 * (T-02.1-40). `gl.info`의 수는 GPU 자원이 쌓이지 않는지 보는 시험용이다.
 */
function ResultProbe({
  box,
  drawn,
}: {
  box: RefObject<HTMLDivElement | null>;
  drawn: Frame;
}) {
  const invalidate = useThree((s) => s.invalidate);
  const rendered = useRef<Frame | null>(null);
  const pending = useRef(0);
  useLayoutEffect(() => {
    // 그린 것이 바뀌면 적을 프레임이 하나는 있어야 한다.
    if (drawn !== rendered.current) invalidate();
  }, [drawn, invalidate]);
  useFrame(({ gl }) => {
    rendered.current = drawn;
    if (pending.current) return;
    pending.current = requestAnimationFrame(() => {
      pending.current = 0;
      if (box.current) {
        writeDrawn(box.current, rendered.current, gpuCounts(gl.info));
      }
    });
  });
  useEffect(() => {
    const element = box.current;
    return () => {
      cancelAnimationFrame(pending.current);
      pending.current = 0;
      if (element) writeDrawn(element, null, null);
    };
  }, [box]);
  return null;
}

/** 장면이 그리는 결과가 지금 입력의 것인가 */
function useResultState(): ResultState {
  const status = useSimStore((s) => s.status);
  const resultQuality = useSimStore((s) => s.resultQuality);
  const showComputing = useSimStore((s) => s.showComputing);
  return resultState({ status, resultQuality, showComputing });
}

/**
 * 장면에 그릴 결과. 레지스트 입체가 무거우면 미리보기 동안 앞의 최종 결과를 둔다(`steady.ts`). 그리는 것과
 * 시험용 속성이 모두 이 하나에서 나와 서로 어긋나지 않는다.
 */
function useDrawable(
  result: SceneResult | null,
  scene: SceneKey,
): SceneResult | null {
  const show = useSimStore((s) => s.view.show);
  const quality = useSimStore((s) => s.resultQuality);
  const held = useRef<SceneResult | null>(null);
  const solid = scene === "pattern" && show === "resist";
  if (!solid || !keepsSolid(result, quality, held.current)) {
    held.current = result;
  }
  return held.current;
}

/**
 * 지금 장면, 결과, 표시에서 무엇이 그려지는가. 그 장면이 그리지 않는 종류(마스크 무늬의 차수와 타깃)는
 * null이라 속성이 없다. "그리지 않는 곳"과 "0개"를 섞지 않는다.
 */
function useDrawn(
  result: SceneResult | null,
  scene: SceneKey,
  sectionIntervals: number | null,
): Drawn | null {
  const show = useSimStore((s) => s.view.show);
  return useMemo(() => {
    if (!result || scene === "wafer") return null;
    const { version, meta, resist, pupil } = result;
    // 마스크 무늬에는 컨투어도 레지스트도 없다.
    const printed = scene === "mask" ? null : resist;
    const optics = scene === "machine" ? pupil : null;
    const content = optics?.content;
    // 퓨필 면에 그리는 것(`Orders.tsx`)과 같은 가름이다.
    const marks =
      content?.kind === "orders" && optics
        ? orderMarks(content, optics.source)
        : null;
    // 입체는 인쇄 패턴 단계의 레지스트 표시에만 선다. 장비의 웨이퍼는 평면도다.
    const solid =
      scene === "pattern" &&
      show === "resist" &&
      printed &&
      printed.state !== "all_removed"
        ? printed
        : null;
    return {
      version,
      contourLines:
        printed?.state === "patterned" ? printed.lineOffsets.length - 1 : 0,
      targetLines:
        scene === "pattern"
          ? resist
            ? resist.targetOffsets.length - 1
            : 0
          : null,
      resistPolygons:
        show === "resist" && printed ? printed.polygonRings.length - 1 : 0,
      resistHeight: solid ? meta.resist_thickness_nm / UNIT_NM.pattern : null,
      // 고리의 수에서 폴리곤마다 하나인 바깥 고리를 뺀다.
      resistHoles: solid
        ? solid.ringOffsets.length - solid.polygonRings.length
        : null,
      sectionIntervals,
      window: printed?.windowNm.join(",") ?? null,
      orders:
        content?.kind === "orders"
          ? selectOrders(content.orders).length
          : content
            ? 0
            : null,
      sourceArcs: optics?.source.length ?? null,
      spectrum: content ? Number(content.kind === "continuous") : null,
      spectrumBacking: content?.kind === "continuous" ? 1 : null,
      orderImages: content ? (marks?.images.length ?? 0) : null,
      orderDots: content ? (marks?.dots.length ?? 0) : null,
      orderArcs: marks?.images.length ? (optics?.source.length ?? null) : null,
      maskEdge:
        (scene === "machine" || scene === "mask") && result.mask
          ? MASK_EDGE
          : null,
    };
  }, [result, scene, show, sectionIntervals]);
}

export default function SceneCanvas({
  box,
  onArrive,
  onBusy,
  onWheelBlocked,
  onTier,
  onContextLost,
}: {
  box: RefObject<HTMLDivElement | null>;
  onArrive: (at: Station) => void;
  onBusy: (busy: boolean) => void;
  onWheelBlocked: () => void;
  /** 지금의 화질. 낮으면 캔버스 아래에 한 줄을 적는다. */
  onTier: (tier: Tier | null) => void;
  /** context를 잃고 돌아오지 않았다. */
  onContextLost: () => void;
}) {
  const [tier, setTier] = useState(currentTier);
  // 안티에일리어싱은 context를 만들 때 정해지고 바꿀 수 없다. 뒤에 낮아지면 그대로 둔다.
  const [glOptions] = useState(() => ({ antialias: currentTier() === "high" }));
  const coarse = useMedia("(pointer: coarse)");
  const narrow = useMedia("(max-width: 899.98px)");
  // `low`로 시작했으면 잴 것이 없다. 한 번 정하면 더 재지 않는다.
  const [measuring, setMeasuring] = useState(() => currentTier() === "high");
  const onFrameSample = useCallback((intervals: number[]) => {
    const decided = decideTier(intervals);
    if (decided === null) return;
    setMeasuring(false);
    if (decided === "low") {
      pageTier = decided;
      setTier(decided);
    }
  }, []);
  // 캔버스가 없으면 null이다.
  useEffect(() => {
    onTier(tier);
    return () => onTier(null);
  }, [tier, onTier]);
  // context가 돌아올 때마다 오른다. 장면을 새로 마운트해 구운 것과 텍스처를 다시 올린다.
  const [restores, setRestores] = useState(0);
  const onRestored = useCallback(() => setRestores((n) => n + 1), []);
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
  // 결과는 여기에서 한 번만 읽어 내려 준다.
  const result = useDrawable(useSceneResult(), sceneOf(drawnLevel));
  const state = useResultState();
  // 단면을 그린 쪽이 알리는 구간의 수
  const [intervals, setIntervals] = useState<number | null>(null);
  const shown = useDrawn(result, sceneOf(drawnLevel), intervals);
  const anchors = useAnchors(
    sceneOf(drawnLevel),
    result,
    shown !== null && shown.resistHeight !== null,
    state,
  );
  const drawn = useMemo(() => ({ state, result: shown }), [state, shown]);
  // 선택된 부품은 지금 보는 곳의 부품이다(시험용 속성).
  const part = partOfStation(at);
  useEffect(() => {
    const element = box.current;
    if (part) element?.setAttribute("data-selected-part", part);
    return () => element?.removeAttribute("data-selected-part");
  }, [box, part]);
  return (
    <>
      <div ref={wrapper} data-testid="scene-view" className="h-full w-full">
        <Canvas
          flat
          frameloop="demand"
          dpr={[1, maxDpr({ tier, coarse, narrow })]}
          gl={glOptions}
          camera={CAMERA}
          onCreated={({ gl }) => {
            // 단면이 재질의 `clippingPlanes`를 쓴다.
            gl.localClippingEnabled = true;
            // 강제 색 모드에서도 결과의 색은 바뀌지 않는다.
            gl.domElement.style.setProperty("forced-color-adjust", "none");
          }}
        >
          <color attach="background" args={[colors.page]} />
          <Level
            key={restores}
            settings={tierSettings(tier)}
            colors={colors}
            box={box}
            result={result}
            state={state}
            onSection={setIntervals}
          />
          <CameraRig
            drawn={result}
            halfNm={
              result
                ? computeView("roi", result.meta).halfWidth
                : ROI_MIN_HALF_WIDTH_NM
            }
            box={box}
            wrapper={wrapper}
            level={drawnLevel}
            onLevel={setDrawnLevel}
            onArrive={onArrive}
            onBusy={onBusy}
            onWheelBlocked={onWheelBlocked}
            onFrameSample={measuring ? onFrameSample : null}
          />
          <LabelProjector anchors={anchors} />
          <FrameProbe box={box} tier={tier} />
          <ContextGuard onRestored={onRestored} onLost={onContextLost} />
          <ResultProbe box={box} drawn={drawn} />
        </Canvas>
      </div>
      {/* 캔버스의 형제다. 장면을 바꾸는 opacity 전환과 캔버스의 포인터 처리에 들지 않는다. */}
      <DimLabels labels={dimLabels(at)} meta={result?.meta ?? null} />
    </>
  );
}
