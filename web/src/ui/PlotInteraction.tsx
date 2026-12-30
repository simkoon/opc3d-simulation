import {
  type KeyboardEvent,
  type PointerEvent,
  useCallback,
  useEffect,
  useRef,
} from "react";
import type { CutPosition } from "../compute/types";
import { formatLength } from "../i18n/format";
import { t } from "../i18n/t";
import { cutDistancePx, draggedPosition } from "../render/cutline";
import {
  anchorCursor,
  cursorFromPointer,
  cursorInView,
  stepCursor,
} from "../render/sample";
import { nmToPlot } from "../render/view";
import {
  selectCutLive,
  useDrawnCut,
  useReadCursor,
  useSimStore,
  useView,
} from "../store/simStore";
import type { PanelId } from "./Axes";

const ANCHOR_HALF_PX = 4;
const SHIFT_CELLS = 10;

/** 히트맵과 마스크 위 선의 심과 후광 굵기(px). 02-UI-SPEC "히트맵 위의 요소" 표. */
export const OVERLAY_WIDTHS = {
  cursor: { core: 1, halo: 3 },
  anchor: { core: 1.5, halo: 4 },
  tile: { core: 1.5, halo: 4 },
  cutline: { core: 2, halo: 5 },
  // 잡을 수 있거나 끄는 중인 컷라인
  cutlineHeld: { core: 3, halo: 5 },
  // 타깃 레이아웃의 점선과 인쇄 컨투어의 실선(02.1-UI-SPEC "2D 분석에 더하는 것")
  target: { core: 1.5, halo: 4 },
  contour: { core: 2, halo: 5 },
} as const;

interface OverlayShapeProps {
  width: { core: number; halo: number };
  dash?: string;
}

interface LineProps extends OverlayShapeProps {
  /** 자리만 두고 칠하지 않는다. */
  hidden?: boolean;
  x1: string | number;
  y1: string | number;
  x2: string | number;
  y2: string | number;
}

/** 선 한 줄: 밝은 심 + 불투명한 어두운 후광. 어느 배경에서도 보인다. */
export function Line({ width, dash, hidden, ...ends }: LineProps) {
  const visibility = hidden ? "hidden" : undefined;
  return (
    <>
      <line
        {...ends}
        visibility={visibility}
        className="stroke-overlay-halo"
        strokeWidth={width.halo}
        strokeDasharray={dash}
      />
      <line
        {...ends}
        visibility={visibility}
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

/**
 * `Heatmap`의 overlay 자리에 들어가는 SVG 조각: 기준점(+)과 읽기 커서의 십자선(컷라인 위의
 * 커서는 컷라인을 가로지르는 선 하나).
 * 두 패널이 같은 표시 영역과 같은 커서를 읽으므로 두 패널에서 같은 위치에 그려진다(D-01).
 * 좌표는 플롯을 100으로 둔 백분율이다.
 */
export function PlotMarks({ panel }: { panel: PanelId }) {
  const view = useView();
  const meta = useSimStore((s) => s.meta);
  const cursor = useReadCursor();
  const cut = useDrawnCut();
  if (!view || !meta) return null;

  const anchor = anchorCursor(meta);
  const a = nmToPlot(view, 100, anchor.xNm, anchor.yNm);
  const c = cursor ? nmToPlot(view, 100, cursor.xNm, cursor.yNm) : null;
  const anchorVisible = cursorInView(anchor, view);
  // 커서가 컷라인 위에 있으면(그래프에서 읽을 때) 컷라인과 나란한 십자선은 칠하지 않는다. 겹쳐
  // 그리면 컷라인이 어두워 보인다. 요소는 남겨 십자선 묶음의 크기가 0이 되지 않게 한다.
  const onCut = (orientation: CutPosition["orientation"], nm: number) =>
    cut?.orientation === orientation && Math.abs(nm - cut.position_nm) < 1e-6;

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
      {cursor && c && (
        <g data-testid={`crosshair-${panel}`}>
          <Line
            x1="0%"
            y1={`${c.y}%`}
            x2="100%"
            y2={`${c.y}%`}
            width={OVERLAY_WIDTHS.cursor}
            hidden={onCut("horizontal", cursor.yNm)}
          />
          <Line
            x1={`${c.x}%`}
            y1="0%"
            x2={`${c.x}%`}
            y2="100%"
            width={OVERLAY_WIDTHS.cursor}
            hidden={onCut("vertical", cursor.xNm)}
          />
        </g>
      )}
    </>
  );
}

/** 컷라인을 잡는 띠: 선 양쪽의 거리(px). 손가락은 넓게 잡는다. */
const GRIP_PX = { mouse: 12, touch: 22 };

interface Drag {
  pointerId: number;
  start: CutPosition;
  x: number;
  y: number;
  /** Esc를 듣는 것을 그만둔다. */
  stopListening: () => void;
}

/**
 * 포인터와 키보드 입력을 받는 투명한 최상단 요소. 플롯 상자 안에 겹쳐 놓는다.
 * 읽기 커서는 스토어에 두어 두 패널이 같은 위치를 그린다. 컷라인 끌기도 여기서 받는다. 요소를 더
 * 겹치면 읽기 커서가 끊긴다. 상자 밖 6px(after)까지 받아 테두리에 걸친 손잡이도 잡힌다.
 */
export function PlotInteraction({ panel }: { panel: PanelId }) {
  const view = useView();
  const hasMeta = useSimStore((s) => s.meta !== null);
  const setCursor = useSimStore((s) => s.setCursor);
  const setFocusedPlot = useSimStore((s) => s.setFocusedPlot);
  const setCutGrip = useSimStore((s) => s.setCutGrip);
  const grip = useSimStore((s) => s.cutGrip);
  const orientation = useSimStore((s) => s.cutline?.orientation);
  const element = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);

  const endDrag = useCallback(() => {
    drag.current?.stopListening();
    drag.current = null;
    useSimStore.getState().setCutGrip(null);
  }, []);
  /** 시작한 자리로 되돌리고 끌기를 끝낸다. */
  const cancelDrag = useCallback(() => {
    const d = drag.current;
    if (!d) return;
    const { cutline, moveCutline } = useSimStore.getState();
    // 끄는 중에 방향이 바뀌었으면 옛 위치를 새 방향에 넣지 않는다.
    if (cutline?.orientation === d.start.orientation) {
      moveCutline(d.start.position_nm);
    }
    endDrag();
  }, [endDrag]);
  useEffect(
    () => () => {
      if (drag.current) endDrag();
    },
    [endDrag],
  );

  // 띠에서 시작한 손가락만 스크롤을 막는다. touch-action은 누른 뒤에 바꿀 수 없어, React의 것과
  // 달리 passive가 아닌 리스너에서 막는다.
  useEffect(() => {
    const node = element.current;
    if (!node) return;
    const block = (e: TouchEvent) => {
      // 관성 스크롤 중에 누르면 막을 수 없고, 막으려 하면 콘솔에 오류가 남는다.
      if (drag.current && e.cancelable) e.preventDefault();
    };
    node.addEventListener("touchstart", block, { passive: false });
    node.addEventListener("touchmove", block, { passive: false });
    return () => {
      node.removeEventListener("touchstart", block);
      node.removeEventListener("touchmove", block);
    };
  }, []);

  /** 플롯 왼쪽 위를 원점으로 한 포인터의 자리와, 거기가 컷라인을 잡는 띠인가 */
  const locate = (e: PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    const state = useSimStore.getState();
    const cut = state.cutline;
    const band = e.pointerType === "touch" ? GRIP_PX.touch : GRIP_PX.mouse;
    const onCut =
      view !== null &&
      cut !== null &&
      selectCutLive(state) &&
      cutDistancePx(cut, view, rect.width, px, py) <= band;
    // 플롯은 정사각형이라 가로 크기를 한 변으로 쓴다.
    return { px, py, size: rect.width, cut: onCut ? cut : null };
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!view || drag.current || e.button !== 0) return;
    const at = locate(e);
    if (!at.cut) {
      // 톡 누른 자리를 읽는다. 마우스는 이미 움직이며 읽었다.
      setCursor(cursorFromPointer(view, at.size, at.px, at.py));
      return;
    }
    // 글자가 선택되지 않게 한다.
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const onKey = (key: globalThis.KeyboardEvent) => {
      if (key.key !== "Escape") return;
      key.preventDefault();
      cancelDrag();
    };
    window.addEventListener("keydown", onKey);
    drag.current = {
      pointerId: e.pointerId,
      start: at.cut,
      x: e.clientX,
      y: e.clientY,
      stopListening: () => window.removeEventListener("keydown", onKey),
    };
    setCutGrip("drag");
    setCursor(null);
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!view) return;
    const d = drag.current;
    if (d) {
      if (e.pointerId !== d.pointerId) return;
      const state = useSimStore.getState();
      const { cutline, moveCutline, meta, scenario } = state;
      // 키보드로 방향이나 패턴을 바꿨으면 끌기를 끝낸다.
      if (
        cutline?.orientation !== d.start.orientation ||
        meta?.preset !== scenario.preset
      ) {
        return endDrag();
      }
      const { width } = e.currentTarget.getBoundingClientRect();
      moveCutline(
        draggedPosition(d.start, view, width, e.clientX - d.x, e.clientY - d.y),
      );
      return;
    }
    const at = locate(e);
    setCutGrip(at.cut ? "hover" : null);
    setCursor(cursorFromPointer(view, at.size, at.px, at.py));
  };

  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    if (!view || drag.current?.pointerId !== e.pointerId) return;
    endDrag();
    if (e.pointerType === "touch") return;
    const at = locate(e);
    setCutGrip(at.cut ? "hover" : null);
    setCursor(cursorFromPointer(view, at.size, at.px, at.py));
  };

  const onPointerLeave = (e: PointerEvent<HTMLDivElement>) => {
    if (drag.current) return;
    setCutGrip(null);
    // 손가락은 떼는 순간 벗어난다. 톡 누른 자리의 값은 남긴다.
    if (e.pointerType !== "touch") setCursor(null);
  };

  const onPointerCancel = () => {
    cancelDrag();
    setCutGrip(null);
    setCursor(null);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    // Alt+왼쪽 같은 브라우저 단축키는 넘긴다.
    if (e.altKey || e.ctrlKey || e.metaKey) return;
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
        // 끄는 중의 Esc는 끌기의 것이다.
        if (!drag.current) state.setCursor(null);
        return;
    }
  };

  const extent = view ? formatLength(2 * view.halfWidth) : "";
  const ariaParams = { w: extent, h: extent };
  const label = view
    ? panel === "aerial"
      ? t("plot.aerial_aria", ariaParams)
      : t("plot.mask_aria", ariaParams)
    : // 아직 계산한 결과가 없으면 크기를 모른다. 그림의 이름은 패널 제목이다.
      t(panel === "aerial" ? "panel.aerial.title" : "panel.mask.title");
  const resize = orientation === "horizontal" ? "ns-resize" : "ew-resize";

  return (
    // 플롯 전체가 하나의 그림이고 포커스를 받아 방향키로 읽는다(UI-SPEC 접근성).
    <div
      ref={element}
      role="img"
      tabIndex={hasMeta ? 0 : -1}
      aria-label={label}
      aria-describedby={`readout-line-${panel}`}
      data-testid={`plot-interact-${panel}`}
      style={grip ? { cursor: resize } : undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerLeave={onPointerLeave}
      onPointerCancel={onPointerCancel}
      onLostPointerCapture={() => drag.current && endDrag()}
      onKeyDown={onKeyDown}
      onFocus={() => setFocusedPlot(panel)}
      onBlur={() => setFocusedPlot(null)}
      className="absolute inset-0 select-none after:absolute after:-inset-1.5 after:content-[''] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
    />
  );
}
