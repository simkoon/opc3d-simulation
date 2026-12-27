import type { KeyboardEvent, PointerEvent } from "react";
import { formatLength } from "../i18n/format";
import { t } from "../i18n/t";
import {
  anchorCursor,
  cursorFromPointer,
  cursorInView,
  stepCursor,
} from "../render/sample";
import { nmToPlot } from "../render/view";
import { useReadCursor, useSimStore, useView } from "../store/simStore";
import type { PanelId } from "./Axes";

const HALO = "rgba(15, 23, 42, 0.6)";
const ANCHOR_HALF_PX = 4;
const SHIFT_CELLS = 10;

interface LineProps {
  x1: string | number;
  y1: string | number;
  x2: string | number;
  y2: string | number;
}

/** 선 한 줄: 흰색 1.5px 선 + 어두운 3px 후광(`overlay-line`). 어느 배경에서도 보인다. */
function Line(p: LineProps) {
  return (
    <>
      <line {...p} stroke={HALO} strokeWidth={3} />
      <line {...p} stroke="#ffffff" strokeWidth={1.5} />
    </>
  );
}

/**
 * `Heatmap`의 overlay 자리에 들어가는 SVG 조각: 기준점(+)과 읽기 커서의 십자선.
 * 두 패널이 같은 표시 영역과 같은 커서를 읽으므로 두 패널에서 같은 위치에 그려진다(D-01).
 * 좌표는 플롯을 100으로 둔 백분율이다.
 */
export function PlotMarks({ panel }: { panel: PanelId }) {
  const view = useView();
  const meta = useSimStore((s) => s.meta);
  const cursor = useReadCursor();
  if (!view || !meta) return null;

  const anchor = anchorCursor(meta);
  const a = nmToPlot(view, 100, anchor.xNm, anchor.yNm);
  const c = cursor ? nmToPlot(view, 100, cursor.xNm, cursor.yNm) : null;
  const anchorVisible = cursorInView(anchor, view);

  return (
    <>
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
            <Line x1={-ANCHOR_HALF_PX} y1={0} x2={ANCHOR_HALF_PX} y2={0} />
            <Line x1={0} y1={-ANCHOR_HALF_PX} x2={0} y2={ANCHOR_HALF_PX} />
          </svg>
        </g>
      )}
      {c && (
        <g data-testid={`crosshair-${panel}`}>
          <Line x1="0%" y1={`${c.y}%`} x2="100%" y2={`${c.y}%`} />
          <Line x1={`${c.x}%`} y1="0%" x2={`${c.x}%`} y2="100%" />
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
