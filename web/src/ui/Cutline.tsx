import type { KeyboardEvent } from "react";
import type { CutPosition } from "../compute/types";
import { formatDim } from "../i18n/format";
import { t } from "../i18n/t";
import { cutRange } from "../render/cutline";
import { nmToPlot } from "../render/view";
import {
  selectCutLive,
  useDrawnCut,
  useSimStore,
  useView,
} from "../store/simStore";
import type { PanelId } from "./Axes";
import { Line, OVERLAY_WIDTHS } from "./PlotInteraction";

// 히트맵 위의 컷라인과 손잡이(02-UI-SPEC "컷라인"). 끌기는 `PlotInteraction`이 받는다.

/** 손잡이의 크기(px). 가로선은 12 x 20이고 세로선은 눕힌다. */
const HANDLE = { along: 12, across: 20 };
/** 방향키와 Shift+방향키, PageUp/PageDown의 한 걸음(nm) */
const STEP_NM = 1;
const BIG_STEP_NM = 10;

/** 플롯을 100으로 둔 백분율 좌표에서의 선과 그 양 끝 */
function geometry(cut: CutPosition, at: { x: number; y: number }) {
  if (cut.orientation === "horizontal") {
    const y = `${at.y}%`;
    return {
      line: { x1: "0%", y1: y, x2: "100%", y2: y },
      ends: [
        { x: "0%", y },
        { x: "100%", y },
      ],
      size: { width: HANDLE.along, height: HANDLE.across },
    };
  }
  const x = `${at.x}%`;
  return {
    line: { x1: x, y1: "0%", x2: x, y2: "100%" },
    ends: [
      { x, y: "0%" },
      { x, y: "100%" },
    ],
    size: { width: HANDLE.across, height: HANDLE.along },
  };
}

/** `Heatmap`의 overlay SVG에 들어가는 컷라인. 손잡이는 테두리에 걸쳐 데이터를 거의 가리지 않는다. */
export function CutMark({ panel }: { panel: PanelId }) {
  const view = useView();
  const cut = useDrawnCut();
  const held = useSimStore((s) => s.cutGrip !== null);
  if (!view || !cut) return null;
  const at = nmToPlot(view, 100, cut.position_nm, cut.position_nm);
  const { line, ends, size } = geometry(cut, at);
  return (
    <g data-testid={`cutline-${panel}`}>
      {ends.map((end) => (
        // 크기가 화면 px로 고정이라 중첩 svg의 원점에 그린다.
        <svg
          key={`${end.x} ${end.y}`}
          aria-hidden="true"
          x={end.x}
          y={end.y}
          width={1}
          height={1}
          overflow="visible"
        >
          <rect
            x={-size.width / 2}
            y={-size.height / 2}
            {...size}
            rx={2}
            className="fill-overlay-line stroke-overlay-halo"
            strokeWidth={2}
          />
        </svg>
      ))}
      <Line
        {...line}
        width={OVERLAY_WIDTHS[held ? "cutlineHeld" : "cutline"]}
      />
    </g>
  );
}

/**
 * aerial 플롯의 손잡이 자리에 놓는 slider. 키보드로 옮긴다. 모양은 `CutMark`가 그리고 이 요소는
 * 투명하며 포커스 링만 보인다. 포인터는 아래의 `PlotInteraction`이 받는다.
 */
export function CutlineHandle() {
  const view = useView();
  const cut = useDrawnCut();
  const live = useSimStore(selectCutLive);
  if (!view || !cut) return null;
  const horizontal = cut.orientation === "horizontal";
  // 가로선은 왼쪽 끝, 세로선은 위쪽 끝의 손잡이에 겹친다.
  const at = nmToPlot(view, 100, cut.position_nm, cut.position_nm);
  const style = horizontal
    ? { left: 0, top: `${at.y}%` }
    : { left: `${at.x}%`, top: 0 };
  // 움직이는 축은 따라가는 축의 다른 쪽이다.
  const [min, max] = cutRange(
    { ...cut, orientation: horizontal ? "vertical" : "horizontal" },
    view,
  );

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    // Alt+왼쪽 같은 브라우저 단축키는 넘긴다.
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const step = e.shiftKey ? BIG_STEP_NM : STEP_NM;
    const to: Record<string, number> = {
      ArrowUp: cut.position_nm + step,
      ArrowRight: cut.position_nm + step,
      ArrowDown: cut.position_nm - step,
      ArrowLeft: cut.position_nm - step,
      PageUp: cut.position_nm + BIG_STEP_NM,
      PageDown: cut.position_nm - BIG_STEP_NM,
      Home: min,
      End: max,
    };
    if (!(e.key in to)) return;
    e.preventDefault();
    if (live) useSimStore.getState().moveCutline(to[e.key]);
  };

  return (
    <div
      role="slider"
      tabIndex={0}
      data-testid="cutline-handle"
      aria-label={t("cutline.handle_aria")}
      aria-orientation={horizontal ? "vertical" : "horizontal"}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={cut.position_nm}
      aria-valuetext={t("cutline.valuetext", {
        axis: horizontal ? "y" : "x",
        v: formatDim(cut.position_nm),
      })}
      aria-disabled={live ? undefined : "true"}
      onKeyDown={onKeyDown}
      style={style}
      className={`pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-overlay-line focus-visible:ring-2 focus-visible:ring-overlay-halo ${
        horizontal ? "h-5 w-3" : "h-3 w-5"
      }`}
    />
  );
}
