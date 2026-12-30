import { ToggleGroup } from "radix-ui";
import type { KeyboardEvent, PointerEvent } from "react";
import type { CutData, CutOrientation, Meta } from "../compute/types";
import {
  formatAxisTick,
  formatCoord,
  formatDim,
  formatField,
  formatIntensity,
  formatLegendTick,
  formatThreshold,
} from "../i18n/format";
import { t } from "../i18n/t";
import { cursorOnCut, cutRange, overSpans } from "../render/cutline";
import { AERIAL_DISPLAY_MAX } from "../render/lut";
import { anchorCursor } from "../render/sample";
import type { View } from "../render/view";
import {
  getCut,
  selectCutMovable,
  useDrawnCut,
  useReadCursor,
  useSimStore,
  useView,
} from "../store/simStore";
import { AxisX, X_AXIS_HEIGHT_PX, Y_AXIS_WIDTH_PX } from "./Axes";
import { NumberField } from "./NumberField.tsx";
import { focusRing } from "./ParamRow";
import { PLOT_COLUMNS } from "./PlotPanel";
import { toggleItemClass } from "./ViewToolbar";

// 컷라인 위의 강도와 임계선(02-UI-SPEC "1D 그래프"). 표시 격자가 아니라 코어가 대역 제한 영상에서
// 읽은 표본을 그대로 잇는다(C-13). 확산 길이가 0보다 크면 확산 뒤의 곡선을 더한다. 임계선이 그
// 곡선과 만나는 곳이 인쇄 컨투어다(D-32). 만나는 점을 표시하거나 폭을 재지 않는다.

/** y축 눈금. 0.5와 1.0에만 가로선을 긋는다. */
const GRID_VALUES = [0.5, 1];
const Y_TICKS = [
  { value: 0, label: formatAxisTick(0) },
  ...[...GRID_VALUES, AERIAL_DISPLAY_MAX].map((value) => ({
    value,
    label: formatLegendTick(value),
  })),
];
const TICK_LENGTH_PX = 4;
const DASH = "6 4";
/** 읽기 점의 반지름(px). 지름 8px. */
const DOT_PX = 4;
/** 넘은 구간의 "이상" 글자가 플롯 밖으로 나가지 않는 가로 자리(%)와, 이웃 글자 사이의 최소 거리(%) */
const OVER_LABEL_RANGE = [12, 88] as const;
const OVER_LABEL_GAP = 24;
/** 그 글자의 기준선(px). 곡선을 가리지 않게 플롯 위, 제목 줄과의 12px 틈에 쓴다. */
const OVER_LABEL_Y = -3;
/** 좌우 방향키와 Shift+방향키의 한 걸음(nm) */
export const STEP_NM = 1;
const BIG_STEP_NM = 10;

/** 컷라인 방향 토글의 한 칸. 고칠 수 없으면 점선 테두리이고 눌리지 않는다. */
const orientationClass = `${toggleItemClass} aria-disabled:cursor-default aria-disabled:border-dashed aria-disabled:data-[state=off]:border-line-control aria-disabled:data-[state=off]:hover:bg-transparent aria-disabled:data-[state=off]:hover:text-ink-secondary`;

/** 플롯 위에서부터 잰 높이의 비율(0~1) */
const heightOf = (value: number) => 1 - value / AERIAL_DISPLAY_MAX;
const percent = (ratio: number) => `${ratio * 100}%`;

/** 표본 번호(실수)를 지금 표시 영역에 대한 가로 백분율로 옮기는 함수 */
function sampleX(cut: CutData, view: View): (i: number) => number {
  const center = cut.orientation === "horizontal" ? view.cx : view.cy;
  const lo = center - view.halfWidth;
  const span = 2 * view.halfWidth;
  const step = (cut.toNm - cut.fromNm) / (cut.values.length - 1);
  return (i) => ((cut.fromNm + step * i - lo) / span) * 100;
}

/** 표본마다의 "x,y". x는 가로 백분율, y는 플롯 높이에 대한 비율이다. */
function curvePoints(cut: CutData, view: View): string {
  const x = sampleX(cut, view);
  return Array.from(cut.values, (v, i) => `${x(i)},${heightOf(v)}`).join(" ");
}

/**
 * 곡선이 색 범위를 넘는 구간: 플롯 위쪽 테두리에 `warning` 선을 긋고 상한 이상이라고 적는다. y축은
 * 넓히지 않는다. 구간이 붙어 있으면 글자는 앞의 것 하나만 쓴다.
 */
function OverMarks({ cut, view }: { cut: CutData; view: View }) {
  const x = sampleX(cut, view);
  const inside = (v: number) => Math.min(100, Math.max(0, v));
  const spans = overSpans(cut.values, AERIAL_DISPLAY_MAX)
    .map(([from, to]) => [inside(x(from)), inside(x(to))])
    .filter(([from, to]) => to > from);
  const text = `${formatLegendTick(AERIAL_DISPLAY_MAX)} ${t("legend.aerial.over")}`;
  let labelled = Number.NEGATIVE_INFINITY;
  return spans.map(([from, to]) => {
    const [min, max] = OVER_LABEL_RANGE;
    const at = Math.min(max, Math.max(min, (from + to) / 2));
    const label = at - labelled >= OVER_LABEL_GAP;
    if (label) labelled = at;
    return (
      <g key={from} data-testid="plot-cutline-over">
        <line
          x1={`${from}%`}
          x2={`${to}%`}
          y1="0%"
          y2="0%"
          strokeWidth={2}
          className="stroke-warning forced-colors:stroke-[CanvasText]"
        />
        {label && (
          <text
            x={`${at}%`}
            y={OVER_LABEL_Y}
            textAnchor="middle"
            paintOrder="stroke"
            strokeWidth={3}
            className="stroke-page fill-ink text-label"
          >
            {text}
          </text>
        )}
      </g>
    );
  });
}

/** 가로축은 컷라인이 따라가는 좌표다. 세로선이면 y다. */
function XAxis({ cut, view }: { cut: CutData; view: View }) {
  return cut.orientation === "horizontal" ? (
    <AxisX panel="cutline" view={view} />
  ) : (
    <AxisX
      panel="cutline"
      view={{ ...view, cx: view.cy }}
      title={t("axis.y")}
    />
  );
}

/** 스크린 리더가 읽는 한 문장: 컷라인의 자리, 곡선의 범위, 임계선. */
function graphLabel(cut: CutData, meta: Meta): string {
  // 조밀한 배열이 아니라 513점이라 펼쳐도 된다.
  return t("plot.cutline_aria", {
    axis: cut.orientation === "horizontal" ? "y" : "x",
    v: formatDim(cut.positionNm),
    min: formatIntensity(Math.min(...cut.values)),
    max: formatIntensity(Math.max(...cut.values)),
    l: formatIntensity(meta.threshold_over_dose),
  });
}

/** 확산 뒤 표본을 aerial 곡선과 같은 좌표로 잇는 path의 `d` */
function resistPath(cut: CutData, view: View): string {
  const x = sampleX(cut, view);
  return Array.from(
    cut.blurred,
    (v, i) => `${i === 0 ? "M" : "L"} ${x(i)},${heightOf(v)}`,
  ).join(" ");
}

/**
 * 두 곡선의 범례. x축 제목의 좌우 빈 자리에 나눠 두어 그래프의 높이와 아래 요소의 자리가 그대로다.
 * 한 줄로 두면 1280 × 720의 어느 쪽에도 들어가지 않는다. 가운뎃점은 낭독에만 남는다.
 */
function GraphKey() {
  const [aerial, resist] = t("graph.key").split(" · ");
  return (
    <p
      data-testid="graph-key"
      className="pointer-events-none absolute inset-x-0 bottom-0 m-0 flex justify-between text-label text-ink-secondary"
    >
      <span>{aerial}</span>
      <span className="sr-only"> · </span>
      <span>{resist}</span>
    </p>
  );
}

/** 그래프 제목 줄: 방향 토글과 위치 입력. 끌기를 대신하는 방법이다(D-23). */
function CutControls() {
  const view = useView();
  const drawn = useDrawnCut();
  const stored = useSimStore((s) => s.cutline);
  const movable = useSimStore(selectCutMovable);
  // 컨트롤은 슬라이더처럼 고른 값을 보인다. 새 패턴의 결과를 기다리는 동안에도 누른 것과 같은 값을
  // 가리킨다. 계산되지 않음이면 화면에 남은 곡선의 자리다.
  const cut = movable && stored ? stored : drawn;
  const moveCutline = useSimStore((s) => s.moveCutline);
  const setCutOrientation = useSimStore((s) => s.setCutOrientation);
  if (!view || !cut) return null;
  const horizontal = cut.orientation === "horizontal";
  const [min, max] = cutRange(
    { ...cut, orientation: horizontal ? "vertical" : "horizontal" },
    view,
  );
  const label = t("cutline.position", { axis: horizontal ? "y" : "x" });
  const items: [CutOrientation, string][] = [
    ["horizontal", t("cutline.horizontal")],
    ["vertical", t("cutline.vertical")],
  ];
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <ToggleGroup.Root
        type="single"
        value={cut.orientation}
        // 선택된 항목을 다시 눌러 빈 값이 오면 무시한다(선택 해제 불가).
        onValueChange={(v) => {
          if (v === "horizontal" || v === "vertical") setCutOrientation(v);
        }}
        aria-label={t("cutline.group")}
        // 패널 안이라 묶음의 면은 한 단 어두운 `page`다.
        className="flex rounded-sm bg-page"
      >
        {items.map(([value, text]) => (
          <ToggleGroup.Item
            key={value}
            value={value}
            data-testid={`cutline-${value}`}
            aria-disabled={movable ? undefined : "true"}
            className={orientationClass}
          >
            {text}
          </ToggleGroup.Item>
        ))}
      </ToggleGroup.Root>
      <div className="flex items-center gap-2">
        <label htmlFor="cutline-position" className="text-label font-semibold">
          {label}
        </label>
        <NumberField
          id="cutline-position"
          testId="cutline-position-input"
          ariaLabel={label}
          value={cut.position_nm}
          step={STEP_NM}
          digits={null}
          signed
          limits={{ min, max }}
          disabled={!movable}
          onCommit={moveCutline}
        />
        <span className="text-label text-ink-secondary">
          {t("control.unit")}
        </span>
      </div>
    </div>
  );
}

/**
 * 읽기 커서가 가리키는 컷라인 위의 점. 좌표와 값은 워커의 같은 답에서 온다(C-13). 커서가 없거나
 * 끄는 중이거나, 그려진 곡선이 다른 방향의 것이면 없다.
 */
function useCutReading(): {
  nm: number;
  value: number;
  /** 같은 점의 확산 뒤 값 */
  blurred: number | null;
} | null {
  const cursor = useReadCursor();
  const sample = useSimStore((s) => s.aerialSample);
  const orientation = useSimStore((s) => s.cutline?.orientation);
  const stale = useSimStore(
    (s) => s.violations.length > 0 || s.cutGrip === "drag",
  );
  if (!cursor || !sample || stale || !orientation) return null;
  if (sample.cutValue === undefined || sample.cutValue === null) return null;
  if (getCut()?.orientation !== orientation) return null;
  return {
    nm: orientation === "horizontal" ? sample.xNm : sample.yNm,
    value: sample.cutValue,
    blurred: sample.cutBlurred ?? null,
  };
}

/** 그래프 아래의 읽기값 줄(20px). 포커스가 있을 때만 스크린 리더에 알린다. */
function CutReadout() {
  const reading = useCutReading();
  const meta = useSimStore((s) => s.meta);
  const orientation = useSimStore((s) => s.cutline?.orientation);
  const notComputed = useSimStore((s) => s.violations.length > 0);
  const focused = useSimStore((s) => s.focusedPlot === "cutline");
  let text = t("readout.cutline_placeholder");
  if (notComputed) {
    text = t("readout.stale");
  } else if (reading && meta) {
    const params = {
      axis: orientation === "horizontal" ? "x" : "y",
      v: formatCoord(reading.nm),
      i: formatIntensity(reading.value),
    };
    const above = (v: number) => v >= meta.threshold_over_dose;
    // 확산이 있으면 인쇄를 정하는 것은 확산 뒤의 값이다. 두 값 모두 워커가 같은 영상에서 읽었다.
    if (meta.diffusion_nm > 0 && reading.blurred !== null) {
      const both = { ...params, j: formatIntensity(reading.blurred) };
      text = above(reading.blurred)
        ? t("readout.cutline_resist_above", both)
        : t("readout.cutline_resist_below", both);
    } else {
      text = above(reading.value)
        ? t("readout.cutline_above", params)
        : t("readout.cutline_below", params);
    }
  }
  return (
    <div
      id="readout-line-cutline"
      data-testid="readout-cutline"
      aria-live={focused ? "polite" : "off"}
      aria-atomic="true"
      className="flex min-h-5 items-center text-label text-ink-secondary"
    >
      {text}
    </div>
  );
}

/** 읽는 점의 세로선과 점. 곡선과 같은 좌표(가로 백분율)다. */
function CutCursor({ view }: { view: View }) {
  const reading = useCutReading();
  const orientation = useSimStore((s) => s.cutline?.orientation);
  if (!reading) return null;
  const center = orientation === "horizontal" ? view.cx : view.cy;
  const x = percent(
    (reading.nm - (center - view.halfWidth)) / (2 * view.halfWidth),
  );
  return (
    <g data-testid="cutline-cursor">
      <line x1={x} x2={x} y1="0%" y2="100%" className="stroke-ink" />
      {reading.value <= AERIAL_DISPLAY_MAX && (
        <circle
          cx={x}
          cy={percent(heightOf(reading.value))}
          r={DOT_PX}
          className="fill-ink stroke-page forced-colors:fill-[CanvasText]"
          strokeWidth={1}
        />
      )}
    </g>
  );
}

/**
 * 그래프의 포인터와 좌우 방향키는 히트맵과 같은 읽기 커서를 컷라인 위로 옮긴다. 두 히트맵의
 * 십자선이 함께 움직인다.
 */
function useGraphInput() {
  const view = useView();
  const setCursor = useSimStore((s) => s.setCursor);
  const setFocusedPlot = useSimStore((s) => s.setFocusedPlot);

  /** 컷라인을 따라가는 좌표를 정해 커서를 그 위에 놓는다. 표시 영역과 타일 안에 둔다. */
  const read = (toNm: (from: number, lo: number, hi: number) => number) => {
    const { cutline, cursor, meta } = useSimStore.getState();
    if (!view || !cutline || !meta) return;
    const horizontal = cutline.orientation === "horizontal";
    const [lo, hi] = cutRange(cutline, view);
    const half = meta.tile_nm[horizontal ? 0 : 1] / 2;
    const from = cursor ?? anchorCursor(meta);
    const along = Math.min(
      Math.min(hi, half),
      Math.max(
        Math.max(lo, -half),
        toNm(horizontal ? from.xNm : from.yNm, lo, hi),
      ),
    );
    setCursor(
      cursorOnCut(
        horizontal
          ? { xNm: along, yNm: from.yNm }
          : { xNm: from.xNm, yNm: along },
        cutline,
      ),
    );
  };

  const onPointer = (e: PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = (e.clientX - rect.left) / rect.width;
    read((_, lo, hi) => lo + ratio * (hi - lo));
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    // Alt+왼쪽 같은 브라우저 단축키는 넘긴다.
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const step = e.shiftKey ? BIG_STEP_NM : STEP_NM;
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      read((from) => from + (e.key === "ArrowRight" ? step : -step));
    } else if (e.key === "Home") {
      e.preventDefault();
      const { meta, cutline } = useSimStore.getState();
      if (!meta) return;
      const anchor = anchorCursor(meta);
      read(() =>
        cutline?.orientation === "horizontal" ? anchor.xNm : anchor.yNm,
      );
    } else if (e.key === "Escape") {
      setCursor(null);
    }
  };

  return {
    onPointerDown: onPointer,
    onPointerMove: onPointer,
    // 손가락은 떼는 순간 벗어난다. 톡 누른 자리의 값은 남기고, 스크롤이 시작되면 지운다.
    onPointerLeave: (e: PointerEvent<HTMLDivElement>) => {
      if (e.pointerType !== "touch") setCursor(null);
    },
    onPointerCancel: () => setCursor(null),
    onKeyDown,
    onFocus: () => setFocusedPlot("cutline"),
    onBlur: () => setFocusedPlot(null),
  };
}

export function CutlineGraph() {
  const meta = useSimStore((s) => s.meta);
  const view = useView();
  const notComputed = useSimStore((s) => s.violations.length > 0);
  // 표본 배열은 React 상태가 아니다. resultVersion이 새 결과를, cutVersion이 새 표본을 알린다.
  useSimStore((s) => s.resultVersion);
  useSimStore((s) => s.cutVersion);
  const cut = getCut();
  const input = useGraphInput();
  const opacity = notComputed ? 0.4 : 1;
  const diffused = meta !== null && meta.diffusion_nm > 0;
  const threshold = meta ? heightOf(meta.threshold_over_dose) : null;

  return (
    <section
      id="cutline-panel"
      data-region="cutline"
      aria-labelledby="cutline-title"
      className="flash flex w-full min-w-0 flex-col rounded-lg border border-line bg-panel p-2"
    >
      {/* 좁으면 두 줄로 꺾인다. */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2
          id="cutline-title"
          tabIndex={-1}
          className={`m-0 text-body font-semibold ${focusRing}`}
        >
          {t("panel.cutline.title")}
        </h2>
        <CutControls />
      </div>
      {/* 위의 8px은 맨 위 눈금 글자의 위 절반이 들어가는 자리다. */}
      <div className="relative mt-1 pt-2">
        <div
          className="grid justify-center"
          style={{ gridTemplateColumns: PLOT_COLUMNS }}
        >
          <div className="relative text-label text-ink-secondary">
            <svg
              aria-hidden="true"
              className="absolute inset-0 h-full w-full overflow-visible"
            >
              {Y_TICKS.map(({ value, label }) => {
                const y = percent(heightOf(value));
                return (
                  <g key={value}>
                    <line
                      x1={Y_AXIS_WIDTH_PX - TICK_LENGTH_PX}
                      x2={Y_AXIS_WIDTH_PX}
                      y1={y}
                      y2={y}
                      stroke="currentColor"
                    />
                    <text
                      x={Y_AXIS_WIDTH_PX - TICK_LENGTH_PX - 4}
                      y={y}
                      textAnchor="end"
                      dominantBaseline="central"
                      fill="currentColor"
                      className="text-label"
                    >
                      {label}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
          <div
            data-testid="plot-cutline"
            role="img"
            tabIndex={meta ? 0 : -1}
            aria-label={
              cut && meta ? graphLabel(cut, meta) : t("panel.cutline.title")
            }
            aria-describedby="readout-line-cutline"
            {...input}
            // 가로로 쓸면 값을 읽고 세로로 쓸면 페이지가 스크롤한다.
            className={`relative h-44 w-full max-w-[480px] touch-pan-y bg-page select-none ${focusRing}`}
          >
            <svg
              aria-hidden="true"
              className="absolute inset-0 h-full w-full overflow-visible"
            >
              {GRID_VALUES.map((value) => (
                <line
                  key={value}
                  x1="0%"
                  x2="100%"
                  y1={percent(heightOf(value))}
                  y2={percent(heightOf(value))}
                  className="stroke-line forced-colors:stroke-[GrayText]"
                  strokeWidth={1}
                />
              ))}
              {cut && view && (
                // 상한을 넘는 부분과 표시 영역 밖은 이 안쪽 svg가 자른다. 좌표는 가로가 백분율,
                // 세로가 비율이라 플롯의 폭이 히트맵과 같이 변한다.
                <svg
                  aria-hidden="true"
                  data-testid="cutline-curve"
                  viewBox="0 0 100 1"
                  preserveAspectRatio="none"
                  width="100%"
                  height="100%"
                  style={{ opacity }}
                >
                  <polyline
                    points={curvePoints(cut, view)}
                    fill="none"
                    className="stroke-ink forced-colors:stroke-[CanvasText]"
                    strokeWidth={2}
                    strokeLinejoin="round"
                    vectorEffect="non-scaling-stroke"
                  />
                </svg>
              )}
              {cut && view && diffused && (
                // aerial 곡선 위, 임계선 아래에 그린다.
                <svg
                  aria-hidden="true"
                  viewBox="0 0 100 1"
                  preserveAspectRatio="none"
                  width="100%"
                  height="100%"
                  style={{ opacity }}
                >
                  <path
                    data-testid="plot-resist-curve"
                    d={resistPath(cut, view)}
                    fill="none"
                    className="stroke-series-before forced-colors:stroke-[LinkText]"
                    strokeWidth={2}
                    strokeLinejoin="round"
                    vectorEffect="non-scaling-stroke"
                  />
                </svg>
              )}
              {threshold !== null && (
                <line
                  data-testid="threshold-line"
                  x1="0%"
                  x2="100%"
                  y1={percent(threshold)}
                  y2={percent(threshold)}
                  className="stroke-accent forced-colors:stroke-[Highlight]"
                  strokeWidth={2}
                  strokeDasharray={DASH}
                  style={{ opacity }}
                />
              )}
              {view && <CutCursor view={view} />}
            </svg>
            <div className="pointer-events-none absolute inset-0 border border-line-control" />
            {/* 테두리 위에 겹쳐 그린다. */}
            {cut && view && (
              <svg
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
                style={{ opacity }}
              >
                <OverMarks cut={cut} view={view} />
              </svg>
            )}
          </div>
          <div className="relative">
            {threshold !== null && meta && (
              <div
                style={{ top: percent(threshold) }}
                className="absolute left-1 -translate-y-1/2 text-label whitespace-nowrap text-ink"
              >
                <span className="block">{t("threshold.label")}</span>
                <span className="block">
                  {formatIntensity(meta.threshold_over_dose)}
                </span>
              </div>
            )}
          </div>
          <div />
          <div style={{ minHeight: X_AXIS_HEIGHT_PX }}>
            {cut && view && <XAxis cut={cut} view={view} />}
          </div>
          <div />
        </div>
        {cut && view && diffused && <GraphKey />}
      </div>
      <CutReadout />
      <p
        data-testid="threshold-explain"
        className="m-0 mt-1 min-h-4 text-label text-ink-secondary"
      >
        {meta &&
          t("threshold.explain", {
            t: formatThreshold(meta.threshold),
            d: formatField(meta.optics.dose, 2),
            l: formatIntensity(meta.threshold_over_dose),
          })}
      </p>
    </section>
  );
}
