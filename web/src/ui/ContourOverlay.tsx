import { useMemo } from "react";
import { polylinesToPath } from "../render/contourPath";
import { getResist, useSimStore, useView } from "../store/simStore";
import type { PanelId } from "./Axes";
import { OVERLAY_WIDTHS } from "./PlotInteraction";

/**
 * path의 좌표계. 플롯 한 변을 이만큼으로 둔다. path는 백분율 좌표를 받지 못해 viewBox를 따로
 * 두고, 선의 굵기와 점선은 화면 px 그대로 둔다(`non-scaling-stroke`).
 */
const BOX = 1000;
const SIZE = { width: BOX, height: BOX };
const TARGET_DASH = "3 3";

interface StrokeProps {
  testId: string;
  d: string;
  width: { core: number; halo: number };
  /** 밝은 심의 색 클래스 */
  core: string;
  dash?: string;
}

/** `Line`과 같은 두 겹: 불투명한 어두운 후광 위에 밝은 심. */
function Stroke({ testId, d, width, core, dash }: StrokeProps) {
  const shared = {
    d,
    fill: "none",
    strokeDasharray: dash,
    vectorEffect: "non-scaling-stroke",
  } as const;
  return (
    <>
      <path
        {...shared}
        className="stroke-overlay-halo"
        strokeWidth={width.halo}
      />
      <path
        {...shared}
        data-testid={testId}
        className={core}
        strokeWidth={width.core}
      />
    </>
  );
}

/**
 * `Heatmap`의 overlay 자리에 들어가는 타깃 점선과 인쇄 컨투어(RES-01). 점은 코어가 대역 제한
 * 영상에서 뽑은 것이고 여기서는 화면 좌표로 옮기기만 한다(C-13, C-17). 계산되지 않음이면 스토어에
 * 컨투어가 없어 아무것도 그리지 않는다.
 */
export function ContourOverlay({ panel }: { panel: PanelId }) {
  // 점 배열은 React 상태가 아니다. resistVersion이 바뀜을 알린다.
  useSimStore((s) => s.resistVersion);
  const data = getResist();
  const view = useView();

  const paths = useMemo(() => {
    if (!data || !view) return null;
    const path = (points: Float32Array, offsets: Uint32Array) =>
      polylinesToPath(points, offsets, view, SIZE);
    return {
      target: path(data.targetPoints, data.targetOffsets),
      contour:
        data.state === "patterned"
          ? path(data.linePoints, data.lineOffsets)
          : "",
    };
  }, [data, view]);
  if (!paths) return null;

  return (
    // 안쪽 svg는 플롯 밖으로 나간 선을 자른다.
    <svg
      aria-hidden="true"
      x="0"
      y="0"
      width="100%"
      height="100%"
      viewBox={`0 0 ${BOX} ${BOX}`}
      preserveAspectRatio="none"
    >
      <Stroke
        testId={`target-${panel}`}
        d={paths.target}
        width={OVERLAY_WIDTHS.target}
        core="stroke-overlay-line"
        dash={TARGET_DASH}
      />
      <Stroke
        testId={`contour-${panel}`}
        d={paths.contour}
        width={OVERLAY_WIDTHS.contour}
        core="stroke-overlay-before"
      />
    </svg>
  );
}
