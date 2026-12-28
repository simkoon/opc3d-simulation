import type { KeyboardEvent, PointerEvent } from "react";
import type { CutOrientation } from "../compute/types";
import { formatLength } from "../i18n/format";
import { t } from "../i18n/t";
import { clampCut } from "../render/cutline";
import {
  anchorCursor,
  cursorFromPointer,
  cursorInView,
  stepCursor,
} from "../render/sample";
import { nmToPlot, type View } from "../render/view";
import { getCut, useReadCursor, useSimStore, useView } from "../store/simStore";
import type { PanelId } from "./Axes";

const ANCHOR_HALF_PX = 4;
const SHIFT_CELLS = 10;

/** 히트맵과 마스크 위 선의 심과 후광 굵기(px). 02-UI-SPEC "히트맵 위의 요소" 표. */
export const OVERLAY_WIDTHS = {
  cursor: { core: 1, halo: 3 },
  anchor: { core: 1.5, halo: 4 },
  tile: { core: 1.5, halo: 4 },
  cutline: { core: 2, halo: 5 },
} as const;

interface OverlayShapeProps {
  width: { core: number; halo: number };
  dash?: string;
}

interface LineProps extends OverlayShapeProps {
  x1: string | number;
  y1: string | number;
  x2: string | number;
  y2: string | number;
}

/** 선 한 줄: 밝은 심 + 불투명한 어두운 후광. 어느 배경에서도 보인다. */
function Line({ width, dash, ...ends }: LineProps) {
  return (
    <>
      <line
        {...ends}
        className="stroke-overlay-halo"
        strokeWidth={width.halo}
        strokeDasharray={dash}
      />
      <line
        {...ends}
        className="stroke-overlay-line"
        strokeWidth={width.core}
        strokeDasharray={dash}
      />
    </>
  );
}

interface RectProps extends OverlayShapeProps {
  x: string;
  y: string;
  w: string;
  h: string;
}

/** `Line`과 같은 두 겹으로 그리는 빈 사각형. */
export function OverlayRect({ x, y, w, h, width, dash }: RectProps) {
  const box = { x, y, width: w, height: h, fill: "none" };
  return (
    <>
      <rect
        {...box}
        className="stroke-overlay-halo"
        strokeWidth={width.halo}
        strokeDasharray={dash}
      />
      <rect
        {...box}
        className="stroke-overlay-line"
        strokeWidth={width.core}
        strokeDasharray={dash}
      />
    </>
  );
}

/** 히트맵을 가로지르는 컷라인. 표시 영역이 바뀐 직후에는 끝으로 당겨 플롯 안에 둔다. */
function CutMark({
  panel,
  view,
  orientation,
  positionNm,
}: {
  panel: PanelId;
  view: View;
  orientation: CutOrientation;
  positionNm: number;
}) {
  const { position_nm } = clampCut(
    { orientation, position_nm: positionNm },
    view,
  );
  const horizontal = orientation === "horizontal";
  const at = nmToPlot(view, 100, position_nm, position_nm);
  const ends = horizontal
    ? { x1: "0%", y1: `${at.y}%`, x2: "100%", y2: `${at.y}%` }
    : { x1: `${at.x}%`, y1: "0%", x2: `${at.x}%`, y2: "100%" };
  return (
    <g data-testid={`cutline-${panel}`}>
      <Line {...ends} width={OVERLAY_WIDTHS.cutline} />
    </g>
  );
}

/**
 * `Heatmap`의 overlay 자리에 들어가는 SVG 조각: 컷라인, 기준점(+), 읽기 커서의 십자선.
 * 두 패널이 같은 표시 영역과 같은 커서를 읽으므로 두 패널에서 같은 위치에 그려진다(D-01).
 * 좌표는 플롯을 100으로 둔 백분율이다.
 */
export function PlotMarks({ panel }: { panel: PanelId }) {
  const view = useView();
  const meta = useSimStore((s) => s.meta);
  const cursor = useReadCursor();
  // 컷라인은 마지막 표본이 읽은 자리에 그린다. resultVersion이 새 결과를, cutVersion이 새 표본을
  // 알린다.
  useSimStore((s) => s.resultVersion);
  useSimStore((s) => s.cutVersion);
  const cut = getCut();
  if (!view || !meta) return null;

  const anchor = anchorCursor(meta);
  const a = nmToPlot(view, 100, anchor.xNm, anchor.yNm);
  const c = cursor ? nmToPlot(view, 100, cursor.xNm, cursor.yNm) : null;
  const anchorVisible = cursorInView(anchor, view);

  return (
    <>
      {cut && (
        <CutMark
          panel={panel}
          view={view}
          orientation={cut.orientation}
          positionNm={cut.positionNm}
        />
      )}
      {anchorVisible && (
        <g data-testid={`anchor-${panel}`}>
          {/* 기준점은 크기가 화면 px로 고정인 십자라 중첩 svg의 원점에 그린다. */}
          <svg
            aria-hidden="true"
            x={`${a.x}%`}
            y={`${a.y}%`}
            width={1}
            height={1}
            overflow="visible"
          >
            <Line
              x1={-ANCHOR_HALF_PX}
              y1={0}
              x2={ANCHOR_HALF_PX}
              y2={0}
              width={OVERLAY_WIDTHS.anchor}
            />
            <Line
              x1={0}
              y1={-ANCHOR_HALF_PX}
              x2={0}
              y2={ANCHOR_HALF_PX}
              width={OVERLAY_WIDTHS.anchor}
            />
          </svg>
        </g>
      )}
      {c && (
        <g data-testid={`crosshair-${panel}`}>
          <Line
            x1="0%"
            y1={`${c.y}%`}
            x2="100%"
            y2={`${c.y}%`}
            width={OVERLAY_WIDTHS.cursor}
          />
          <Line
            x1={`${c.x}%`}
            y1="0%"
            x2={`${c.x}%`}
            y2="100%"
            width={OVERLAY_WIDTHS.cursor}
          />
        </g>
      )}
    </>
  );
}

/**
 * 포인터와 키보드 입력을 받는 투명한 최상단 요소. 플롯 상자 안에 겹쳐 놓는다.
 * 읽기 커서는 스토어에 두어 두 패널이 같은 위치를 그린다.
 */
export function PlotInteraction({ panel }: { panel: PanelId }) {
  const view = useView();
  const hasMeta = useSimStore((s) => s.meta !== null);
  const setCursor = useSimStore((s) => s.setCursor);
  const setFocusedPlot = useSimStore((s) => s.setFocusedPlot);

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!view) return;
    const rect = e.currentTarget.getBoundingClientRect();
    // 플롯은 정사각형이라 가로 크기를 한 변으로 쓴다.
    setCursor(
      cursorFromPointer(
        view,
        rect.width,
        e.clientX - rect.left,
        e.clientY - rect.top,
      ),
    );
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const state = useSimStore.getState();
    if (!view || !state.meta) return;
    const cells = e.shiftKey ? SHIFT_CELLS : 1;
    const step = (dx: number, dy: number) => {
      e.preventDefault();
      if (!state.meta) return;
      state.setCursor(
        stepCursor(state.cursor, dx * cells, dy * cells, state.meta, view),
      );
    };
    switch (e.key) {
      case "ArrowRight":
        return step(1, 0);
      case "ArrowLeft":
        return step(-1, 0);
      case "ArrowUp":
        return step(0, 1);
      case "ArrowDown":
        return step(0, -1);
      case "Home":
        e.preventDefault();
        state.setCursor(anchorCursor(state.meta));
        return;
      case "Escape":
        state.setCursor(null);
        return;
    }
  };

  const extent = view ? formatLength(2 * view.halfWidth) : "";
  const ariaParams = { w: extent, h: extent };
  const label = view
    ? panel === "aerial"
      ? t("plot.aerial_aria", ariaParams)
      : t("plot.mask_aria", ariaParams)
    : undefined;

  return (
    // 플롯 전체가 하나의 그림이고 포커스를 받아 방향키로 읽는다(UI-SPEC 접근성).
    <div
      role="img"
      tabIndex={hasMeta ? 0 : -1}
      aria-label={label}
      aria-describedby={`readout-line-${panel}`}
      data-testid={`plot-interact-${panel}`}
      onPointerMove={onPointerMove}
      onPointerLeave={() => setCursor(null)}
      onKeyDown={onKeyDown}
      onFocus={() => setFocusedPlot(panel)}
      onBlur={() => setFocusedPlot(null)}
      className="absolute inset-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
    />
  );
}
